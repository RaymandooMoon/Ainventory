import { pushBackHandler } from '../../utils/nativeBridge.ts';
import { useModalA11y } from '../../hooks/useModalA11y.ts';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  clearAiConsentDeclineCooldown,
  isAiConsentRequiredError,
} from '../../services/aiConsentGate.ts';
import {
  type CaptureMotionTelemetry,
  type CaptureProofPurpose,
  createCaptureProofSession,
  isCaptureChallengeExpiredError,
  isCaptureCheckUnavailableError,
  isCaptureSessionValid,
  verifyCaptureProofBurst,
} from '../../services/possessionCaptureService';
import { tx } from '../../utils/i18n.ts';
import {
  AI_CONSENT_REFUSED_COPY,
  CAPTURE_CHECK_UNAVAILABLE_CODE,
  CAPTURE_CHECK_UNAVAILABLE_COPY,
} from '../common/aiConsentCopy.ts';

export interface LivePossessionCaptureResult {
  frameADataUrl: string;
  frameBDataUrl: string;
  captureProofToken: string;
  challengeId: string;
  livenessScore: number;
}

interface LivePossessionCameraProps {
  open: boolean;
  purpose: CaptureProofPurpose;
  garmentId?: number | null;
  lang?: 'ko' | 'en';
  title?: string;
  onCaptured: (result: LivePossessionCaptureResult) => void;
  onClose: () => void;
}

const MOTION_PROMPT_LABELS: Record<string, { ko: string; en: string }> = {
  tilt_left: {
    ko: '촬영 버튼을 누른 뒤 옷을 왼쪽으로 살짝 기울여 주세요',
    en: 'Tap shutter, then gently tilt the garment left',
  },
  tilt_right: {
    ko: '촬영 버튼을 누른 뒤 옷을 오른쪽으로 살짝 기울여 주세요',
    en: 'Tap shutter, then gently tilt the garment right',
  },
  move_closer: {
    ko: '촬영 버튼을 누른 뒤 카메라를 조금 더 가까이 가져가 주세요',
    en: 'Tap shutter, then move the camera slightly closer',
  },
  zoom_in_slightly: {
    ko: '촬영 버튼을 누른 뒤 카메라를 조금 더 가까이 가져가 주세요',
    en: 'Tap shutter, then move the camera slightly closer',
  },
  angle_shift: {
    ko: '촬영 버튼을 누른 뒤 촬영 각도를 살짝 바꿔 주세요',
    en: 'Tap shutter, then shift the viewing angle slightly',
  },
};

const TELEMETRY_SAMPLE_SIZE = 64;

interface CapturedFrameSnapshot {
  dataUrl: string;
  lumaSample: Float32Array | null;
}

interface PendingCapturePayload {
  challengeId: string;
  frameADataUrl: string;
  frameBDataUrl: string;
  cameraMeta: {
    deviceLabel: string;
    facingMode?: string;
    width?: number;
    height?: number;
    liveStream: boolean;
  };
  motionDelta: number;
  motionTelemetry: CaptureMotionTelemetry;
}

function captureVideoFrameSnapshot(video: HTMLVideoElement): CapturedFrameSnapshot {
  const maxWidth = 1080;
  const vw = video.videoWidth || 720;
  const vh = video.videoHeight || 960;
  const scale = vw > maxWidth ? maxWidth / vw : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(320, Math.round(vw * scale));
  canvas.height = Math.max(320, Math.round(vh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: '', lumaSample: null };
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);

  // Downsample to 64x64 grayscale for fast real-time liveness frame-diff
  let lumaSample: Float32Array | null = null;
  try {
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = TELEMETRY_SAMPLE_SIZE;
    sampleCanvas.height = TELEMETRY_SAMPLE_SIZE;
    const sctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
    if (sctx) {
      sctx.drawImage(canvas, 0, 0, TELEMETRY_SAMPLE_SIZE, TELEMETRY_SAMPLE_SIZE);
      const rgba = sctx.getImageData(0, 0, TELEMETRY_SAMPLE_SIZE, TELEMETRY_SAMPLE_SIZE).data;
      const total = TELEMETRY_SAMPLE_SIZE * TELEMETRY_SAMPLE_SIZE;
      const luma = new Float32Array(total);
      for (let i = 0; i < total; i += 1) {
        const o = i * 4;
        luma[i] = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]) / 255;
      }
      lumaSample = luma;
    }
  } catch {
    lumaSample = null;
  }
  return { dataUrl, lumaSample };
}

function computeFrameStats(luma: Float32Array): { cx: number; cy: number; spread: number } {
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;
  const n = TELEMETRY_SAMPLE_SIZE;
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const w = 0.05 + luma[y * n + x];
      sumW += w;
      sumX += (x / n) * w;
      sumY += (y / n) * w;
    }
  }
  const cx = sumW > 0 ? sumX / sumW : 0.5;
  const cy = sumW > 0 ? sumY / sumW : 0.5;
  let spreadSum = 0;
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const dx = x / n - cx;
      const dy = y / n - cy;
      spreadSum += Math.hypot(dx, dy) * (0.05 + luma[y * n + x]);
    }
  }
  return { cx, cy, spread: sumW > 0 ? spreadSum / sumW : 0.25 };
}

function computeMotionTelemetry(
  sampleA: Float32Array | null,
  sampleB: Float32Array | null,
  gyroDelta: number | null,
  durationMs: number
): { motionDelta: number; telemetry: CaptureMotionTelemetry } {
  if (!sampleA || !sampleB || sampleA.length !== sampleB.length) {
    return {
      motionDelta: gyroDelta != null ? Math.min(1, Number((gyroDelta / 25).toFixed(4))) : 0.08,
      telemetry: {
        pixelDelta: 0.08,
        dx: 0,
        dy: 0,
        scaleRatio: 1,
        gyroDelta,
        durationMs,
      },
    };
  }
  let diffSum = 0;
  for (let i = 0; i < sampleA.length; i += 1) {
    diffSum += Math.abs(sampleA[i] - sampleB[i]);
  }
  const pixelDelta = Number((diffSum / sampleA.length).toFixed(4));
  const statsA = computeFrameStats(sampleA);
  const statsB = computeFrameStats(sampleB);
  const dx = Number((statsB.cx - statsA.cx).toFixed(4));
  const dy = Number((statsB.cy - statsA.cy).toFixed(4));
  const scaleRatio = Number((statsB.spread / Math.max(0.01, statsA.spread)).toFixed(4));
  const combinedDelta = Number(
    Math.min(1, Math.max(pixelDelta, Math.hypot(dx, dy) * 2.4, (gyroDelta || 0) / 30)).toFixed(4)
  );
  return {
    motionDelta: combinedDelta,
    telemetry: {
      pixelDelta,
      dx,
      dy,
      scaleRatio,
      gyroDelta,
      durationMs,
    },
  };
}

export default function LivePossessionCamera({
  open,
  purpose,
  garmentId = null,
  lang = 'ko',
  title,
  onCaptured,
  onClose,
}: LivePossessionCameraProps) {
  const isEn = lang === 'en';
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionGenRef = useRef(0);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [challengeId, setChallengeId] = useState('');
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const [motionCode, setMotionCode] = useState('tilt_left');
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'ready' | 'capturing' | 'verifying' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [consentRequired, setConsentRequired] = useState(false);
  const [checkUnavailable, setCheckUnavailable] = useState(false);
  const [pendingCapture, setPendingCapture] = useState<PendingCapturePayload | null>(null);

  const stopCamera = useCallback(() => {
    sessionGenRef.current += 1;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const closeCamera = useCallback(() => {
    stopCamera();
    setPendingCapture(null);
    setCheckUnavailable(false);
    setSessionExpiresAt(null);
    onClose();
  }, [stopCamera, onClose]);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalA11y({ open, containerRef: dialogRef, onClose: closeCamera });

  useEffect(() => {
    if (!open) return undefined;
    return pushBackHandler(() => {
      closeCamera();
      return true;
    });
  }, [open, closeCamera]);

  const startSessionAndCamera = useCallback(async () => {
    stopCamera();
    const gen = sessionGenRef.current;
    setErrorMsg('');
    setConsentRequired(false);
    setCheckUnavailable(false);
    setPendingCapture(null);
    setSessionExpiresAt(null);
    setCameraStatus('idle');

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('error');
      setErrorMsg(
        isEn
          ? 'Live camera is not available in this browser.'
          : '이 브라우저에서는 라이브 카메라를 열 수 없습니다.'
      );
      return;
    }

    try {
      const session = await createCaptureProofSession(purpose, garmentId);
      if (sessionGenRef.current !== gen) return;

      if (!session?.ok || !session.challengeId) {
        setCameraStatus('error');
        setErrorMsg(
          session?.error ||
            (isEn ? 'Could not start verification session.' : '실물 촬영 세션을 시작하지 못했습니다.')
        );
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 1600 },
        },
        audio: false,
      });

      if (sessionGenRef.current !== gen) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      streamRef.current = stream;
      setChallengeId(session.challengeId);
      setSessionExpiresAt(
        session.expiresAt ||
          (session.ttlSec > 0 ? new Date(Date.now() + session.ttlSec * 1000).toISOString() : null)
      );
      setMotionCode(session.motionPromptCode || 'tilt_left');
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      if (sessionGenRef.current === gen) {
        setCameraStatus('ready');
      }
    } catch (err) {
      if (sessionGenRef.current !== gen) return;
      setCameraStatus('error');
      const message = err instanceof Error ? err.message : '';
      setErrorMsg(
        message.toLowerCase().includes('permission') || message.toLowerCase().includes('denied')
          ? isEn
            ? 'Camera permission is required for physical verification.'
            : '실물 촬영을 위해 카메라 권한을 허용해 주세요.'
          : isEn
            ? 'Unable to open live camera. Please try again.'
            : '라이브 카메라를 열지 못했습니다. 다시 시도해 주세요.'
      );
    }
  }, [facingMode, garmentId, isEn, purpose, stopCamera]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      return undefined;
    }
    void startSessionAndCamera();
    return () => {
      stopCamera();
    };
  }, [open, startSessionAndCamera, stopCamera]);

  const submitPendingCapture = useCallback(
    async (payload: PendingCapturePayload, gen: number) => {
      setCameraStatus('verifying');
      setErrorMsg('');
      setConsentRequired(false);
      setCheckUnavailable(false);
      try {
        const verified = await verifyCaptureProofBurst(payload);

        if (sessionGenRef.current !== gen) return;
        if (!verified?.ok || !verified.captureProofToken) {
          if (verified?.code === CAPTURE_CHECK_UNAVAILABLE_CODE) {
            setPendingCapture(payload);
            setCheckUnavailable(true);
            setCameraStatus('error');
            setErrorMsg(
              tx(lang, CAPTURE_CHECK_UNAVAILABLE_COPY.ko, CAPTURE_CHECK_UNAVAILABLE_COPY.en)
            );
            return;
          }
          if (
            verified?.code === 'CHALLENGE_EXPIRED' ||
            verified?.code === 'CHALLENGE_NOT_FOUND' ||
            verified?.code === 'CHALLENGE_ALREADY_USED'
          ) {
            await startSessionAndCamera();
            return;
          }
          setPendingCapture(null);
          setCameraStatus('error');
          setErrorMsg(
            verified?.error ||
              (isEn
                ? 'Live verification failed. Move the garment slightly and retake.'
                : '실물 촬영 확인에 실패했습니다. 옷을 살짝 움직여 다시 촬영해 주세요.')
          );
          return;
        }

        setPendingCapture(null);
        setCheckUnavailable(false);
        setSessionExpiresAt(null);
        stopCamera();
        onCaptured({
          frameADataUrl: payload.frameADataUrl,
          frameBDataUrl: payload.frameBDataUrl,
          captureProofToken: verified.captureProofToken,
          challengeId: verified.challengeId,
          livenessScore: verified.livenessScore,
        });
      } catch (err) {
        if (sessionGenRef.current !== gen) return;
        if (isAiConsentRequiredError(err)) {
          setPendingCapture(payload);
          setConsentRequired(true);
          setCheckUnavailable(false);
          setCameraStatus('ready');
          setErrorMsg(
            tx(lang, AI_CONSENT_REFUSED_COPY.liveCapture.ko, AI_CONSENT_REFUSED_COPY.liveCapture.en)
          );
          return;
        }
        if (isCaptureCheckUnavailableError(err)) {
          setPendingCapture(payload);
          setCheckUnavailable(true);
          setConsentRequired(false);
          setCameraStatus('error');
          setErrorMsg(
            tx(lang, CAPTURE_CHECK_UNAVAILABLE_COPY.ko, CAPTURE_CHECK_UNAVAILABLE_COPY.en)
          );
          return;
        }
        if (isCaptureChallengeExpiredError(err)) {
          await startSessionAndCamera();
          return;
        }
        setPendingCapture(null);
        setCheckUnavailable(false);
        setConsentRequired(false);
        setCameraStatus('error');
        setErrorMsg(
          err instanceof Error && err.message
            ? err.message
            : isEn
              ? 'Could not verify live capture. Please try again.'
              : '실물 촬영 확인 중 오류가 발생했습니다. 다시 시도해 주세요.'
        );
      }
    },
    [isEn, lang, onCaptured, startSessionAndCamera, stopCamera]
  );

  const handleRetry = () => {
    clearAiConsentDeclineCooldown();
    if (pendingCapture && (checkUnavailable || consentRequired)) {
      if (isCaptureSessionValid(sessionExpiresAt)) {
        void submitPendingCapture(pendingCapture, sessionGenRef.current);
        return;
      }
    }
    void startSessionAndCamera();
  };

  const handleCapture = async () => {
    const gen = sessionGenRef.current;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream || !challengeId || cameraStatus !== 'ready') return;

    clearAiConsentDeclineCooldown();
    setCameraStatus('capturing');
    setErrorMsg('');
    setConsentRequired(false);
    setCheckUnavailable(false);

    let firstOrientation: { beta: number; gamma: number } | null = null;
    let maxGyroDelta = 0;
    let sawOrientation = false;
    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.beta !== 'number' || typeof ev.gamma !== 'number') return;
      sawOrientation = true;
      if (!firstOrientation) {
        firstOrientation = { beta: ev.beta, gamma: ev.gamma };
        return;
      }
      const delta = Math.hypot(ev.beta - firstOrientation.beta, ev.gamma - firstOrientation.gamma);
      if (delta > maxGyroDelta) maxGyroDelta = delta;
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('deviceorientation', onOrientation);
    }

    try {
      const startedAt = performance.now();
      const snapA = captureVideoFrameSnapshot(video);
      // 450ms live motion interval between Frame A and Frame B
      await new Promise((resolve) => window.setTimeout(resolve, 450));
      if (sessionGenRef.current !== gen) return;
      const snapB = captureVideoFrameSnapshot(video);
      const durationMs = Math.max(100, Math.round(performance.now() - startedAt));

      if (!snapA.dataUrl || !snapB.dataUrl) {
        throw new Error(isEn ? 'Could not read camera frames.' : '카메라 프레임을 읽지 못했습니다.');
      }

      const { motionDelta, telemetry } = computeMotionTelemetry(
        snapA.lumaSample,
        snapB.lumaSample,
        sawOrientation ? Number(maxGyroDelta.toFixed(2)) : null,
        durationMs
      );

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      const payload: PendingCapturePayload = {
        challengeId,
        frameADataUrl: snapA.dataUrl,
        frameBDataUrl: snapB.dataUrl,
        cameraMeta: {
          deviceLabel: track?.label || 'Live Hardware Camera',
          facingMode: settings.facingMode || facingMode,
          width: settings.width || video.videoWidth,
          height: settings.height || video.videoHeight,
          liveStream: Boolean(track && track.readyState === 'live'),
        },
        motionDelta,
        motionTelemetry: telemetry,
      };
      await submitPendingCapture(payload, gen);
    } catch (err) {
      if (sessionGenRef.current !== gen) return;
      setPendingCapture(null);
      setCheckUnavailable(false);
      setConsentRequired(false);
      setCameraStatus('error');
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : isEn
            ? 'Could not verify live capture. Please try again.'
            : '실물 촬영 확인 중 오류가 발생했습니다. 다시 시도해 주세요.'
      );
    } finally {
      if (typeof window !== 'undefined') {
        window.removeEventListener('deviceorientation', onOrientation);
      }
    }
  };

  if (!open) return null;

  const promptCopy = MOTION_PROMPT_LABELS[motionCode] || MOTION_PROMPT_LABELS.tilt_left;
  const statusBanner =
    pendingCapture && checkUnavailable
      ? tx(lang, '찍은 사진을 화면에 남겨 두었어요', 'Your photos stay on screen')
      : cameraStatus === 'capturing'
        ? isEn
          ? 'Hold steady and tilt slightly...'
          : '살짝 기울이며 두 번째 프레임을 담고 있어요...'
        : cameraStatus === 'verifying'
          ? isEn
            ? 'Checking live capture proof...'
            : '실물 촬영을 확인하고 있어요...'
          : isEn
            ? promptCopy.en
            : promptCopy.ko;

  return (
    <div
      className="live-cam-backdrop"
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={title || (isEn ? 'Live Physical Camera' : '라이브 실물 촬영')}
      data-live-possession-camera="true"
    >
      <div className="live-cam-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldCheck size={18} />
          <span style={{ fontSize: '0.875rem', fontWeight: 660 }}>
            {title || (isEn ? 'Live Physical Camera' : '라이브 실물 촬영')}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            disabled={cameraStatus === 'capturing' || cameraStatus === 'verifying'}
            onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
            aria-label={isEn ? 'Switch camera' : '카메라 전환'}
            style={{
              width: 36,
              height: 36,
              borderRadius: '9999px',
              border: '1px solid rgba(245,245,247,0.18)',
              background: 'transparent',
              color: '#f5f5f7',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={16} />
          </button>
          <button
            type="button"
            onClick={closeCamera}
            aria-label={isEn ? 'Close camera' : '카메라 닫기'}
            style={{
              width: 36,
              height: 36,
              borderRadius: '9999px',
              border: '1px solid rgba(245,245,247,0.18)',
              background: 'transparent',
              color: '#f5f5f7',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="live-cam-stage">
        <video
          ref={videoRef}
          className="live-cam-video"
          playsInline
          muted
          autoPlay
        />
        {pendingCapture && checkUnavailable && (
          <div
            data-live-camera-pending-frames="true"
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(0, 0, 0, 0.72)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              padding: 20,
            }}
          >
            <img
              src={pendingCapture.frameADataUrl}
              alt={tx(lang, '촬영 사진 1', 'Captured photo 1')}
              style={{ width: '44%', maxHeight: '62%', objectFit: 'cover', borderRadius: 12 }}
            />
            <img
              src={pendingCapture.frameBDataUrl}
              alt={tx(lang, '촬영 사진 2', 'Captured photo 2')}
              style={{ width: '44%', maxHeight: '62%', objectFit: 'cover', borderRadius: 12 }}
            />
          </div>
        )}
        <div className="live-cam-frame-guide" aria-hidden="true" />
        <div className="live-cam-prompt-pill">{statusBanner}</div>
        {errorMsg && (
          <div
            role={consentRequired ? 'status' : 'alert'}
            data-live-camera-consent-notice={consentRequired ? 'true' : undefined}
            data-live-camera-unavailable-notice={checkUnavailable ? 'true' : undefined}
            style={{
              position: 'absolute',
              bottom: 20,
              left: 20,
              right: 20,
              padding: '12px 14px',
              borderRadius: 14,
              background:
                consentRequired || checkUnavailable
                  ? 'rgba(28, 28, 30, 0.92)'
                  : 'rgba(180, 35, 24, 0.92)',
              border:
                consentRequired || checkUnavailable
                  ? '1px solid rgba(255, 255, 255, 0.22)'
                  : 'none',
              color: '#ffffff',
              fontSize: '0.8125rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              data-live-camera-retry="true"
              onClick={handleRetry}
              style={{
                flexShrink: 0,
                padding: '6px 10px',
                borderRadius: 9999,
                border: '1px solid rgba(255,255,255,0.4)',
                background: 'transparent',
                color: '#ffffff',
                fontSize: '0.75rem',
                fontWeight: 650,
                cursor: 'pointer',
              }}
            >
              {consentRequired
                ? tx(lang, '다시 확인', 'Verify again')
                : tx(lang, '다시 시도', 'Retry')}
            </button>
          </div>
        )}
      </div>

      <div className="live-cam-controls">
        <span style={{ fontSize: '0.75rem', color: '#a1a1aa' }}>
          {isEn
            ? 'Live camera only · Gallery uploads are disabled for proof of ownership'
            : '실물 소유 확인을 위해 라이브 카메라 촬영만 지원합니다'}
        </span>
        <button
          type="button"
          className="live-cam-shutter"
          disabled={cameraStatus !== 'ready'}
          onClick={() => void handleCapture()}
          aria-label={isEn ? 'Capture garment photo' : '실물 촬영하기'}
          data-live-camera-shutter="true"
        >
          <span className="live-cam-shutter-inner">
            <Camera size={22} style={{ color: '#000000', marginTop: 15 }} />
          </span>
        </button>
      </div>
    </div>
  );
}
