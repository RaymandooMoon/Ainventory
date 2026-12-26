/**
 * What the chairman is told after sending a directive: whether it was stored, and, as a fact of
 * its own, what happened to the mail that was asked for.
 */

export interface ChairmanCommandReply {
  emailStatus?: 'sent' | 'failed' | 'not_configured' | 'not_requested';
  emailStatusRecorded?: boolean;
  emailResult?: { delivered?: boolean } | null;
}

export interface ChairmanCommandResult {
  ok: boolean;
  message: string;
  /** Set when the directive is stored but its mail did not go, or its result is not known. */
  mailProblem?: string | null;
}

export function describeStoredCommand(
  reply: ChairmanCommandReply,
  mailRequested: boolean,
  isKo: boolean
): ChairmanCommandResult {
  const emailStatus =
    reply.emailStatus ??
    (reply.emailResult?.delivered ? 'sent' : mailRequested ? 'unknown' : 'not_requested');

  const problems: string[] = [];
  if (emailStatus === 'failed') {
    problems.push(isKo ? '메일은 보내지 못했어요.' : "The email couldn't be sent.");
  } else if (emailStatus === 'not_configured') {
    problems.push(
      isKo ? '메일 설정 전이라 보내지 않았어요.' : "The email wasn't sent: mail isn't set up yet."
    );
  } else if (emailStatus === 'unknown') {
    problems.push(isKo ? '메일 결과를 확인하지 못했어요.' : "Couldn't confirm the email result.");
  }
  if (reply.emailStatusRecorded === false) {
    problems.push(
      isKo ? '메일 결과를 기록하지 못했어요.' : "The email result couldn't be recorded."
    );
  }

  const accepted =
    emailStatus !== 'sent' ? '' : isKo ? ' (메일 서비스가 접수함)' : ' (accepted by the mail service)';
  return {
    ok: true,
    message: isKo ? `지시를 저장했어요${accepted}.` : `Directive saved${accepted}.`,
    mailProblem: problems.length > 0 ? problems.join(' ') : null,
  };
}
