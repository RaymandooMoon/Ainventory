import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, ShieldCheck, X } from 'lucide-react';
import {
  type CaptureProofPurpose,
  createCaptureProofSession,
  verifyCaptureProofBurst,
} from '../../services/possessionCaptureService';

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

function captureVideoFrame(video: HTMLVideoElement): string {
  const maxWidth = 1080;
  const vw = video.videoWidth || 720;
  const vh = video.videoHeight || 960;
  const scale = vw > maxWidth ? maxWidth / vw : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(320, Math.round(vw * scale));
  canvas.height = Math.max(320, Math.round(vh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.86);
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
  const [motionCode, setMotionCode] = useState('tilt_left');
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'ready' | 'capturing' | 'verifying' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');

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

  const startSessionAndCamera = useCallback(async () => {
    stopCamera();
    const gen = sessionGenRef.current;
    setErrorMsg('');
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

  const handleCapture = async () => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream || !challengeId || cameraStatus !== 'ready') return;

    setCameraStatus('capturing');
    setErrorMsg('');

    try {
      const frameADataUrl = captureVideoFrame(video);
      // 450ms live motion interval between Frame A and Frame B
      await new Promise((resolve) => window.setTimeout(resolve, 450));
      const frameBDataUrl = captureVideoFrame(video);

      if (!frameADataUrl || !frameBDataUrl) {
        throw new Error(isEn ? 'Could not read camera frames.' : '카메라 프레임을 읽지 못했습니다.');
      }

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      setCameraStatus('verifying');

      const verified = await verifyCaptureProofBurst({
        challengeId,
        frameADataUrl,
        frameBDataUrl,
        cameraMeta: {
          deviceLabel: track?.label || 'Live Hardware Camera',
          facingMode: settings.facingMode || facingMode,
          width: settings.width || video.videoWidth,
          height: settings.height || video.videoHeight,
          liveStream: Boolean(track && track.readyState === 'live'),
        },
        motionDelta: 0.35,
      });

      if (!verified?.ok || !verified.captureProofToken) {
        setCameraStatus('error');
        setErrorMsg(
          verified?.error ||
            (isEn
              ? 'Live verification failed. Move the garment slightly and retake.'
              : '실물 촬영 확인에 실패했습니다. 옷을 살짝 움직여 다시 촬영해 주세요.')
        );
        return;
      }

      stopCamera();
      onCaptured({
        frameADataUrl,
        frameBDataUrl,
        captureProofToken: verified.captureProofToken,
        challengeId: verified.challengeId,
        livenessScore: verified.livenessScore,
      });
    } catch (err) {
      setCameraStatus('error');
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : isEn
            ? 'Could not verify live capture. Please try again.'
            : '실물 촬영 확인 중 오류가 발생했습니다. 다시 시도해 주세요.'
      );
    }
  };

  if (!open) return null;

  const promptCopy = MOTION_PROMPT_LABELS[motionCode] || MOTION_PROMPT_LABELS.tilt_left;
  const statusBanner =
    cameraStatus === 'capturing'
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
            onClick={() => {
              stopCamera();
              onClose();
            }}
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
        <div className="live-cam-frame-guide" aria-hidden="true" />
        <div className="live-cam-prompt-pill">{statusBanner}</div>
        {errorMsg && (
          <div
            role="alert"
            style={{
              position: 'absolute',
              bottom: 20,
              left: 20,
              right: 20,
              padding: '12px 14px',
              borderRadius: 14,
              background: 'rgba(180, 35, 24, 0.92)',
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
              onClick={() => void startSessionAndCamera()}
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
              {isEn ? 'Retry' : '다시 시도'}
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
