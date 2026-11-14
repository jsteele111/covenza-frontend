import { IconShieldCheck } from "@tabler/icons-react";

/**
 * The audit status, in the wording agreed for public use (November 2026).
 * One component so the badge reads the same wherever it appears; change it
 * here once the final report is published.
 */
export const AUDIT_STATUS = "Audited by Zealynx — fixes under verification, final report pending";

export function AuditBadge({ style }) {
  return (
    <span className="audit-badge" style={style}>
      <IconShieldCheck size={15} aria-hidden="true" />
      {AUDIT_STATUS}
    </span>
  );
}
