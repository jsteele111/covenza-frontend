import { IconShieldCheck } from "@tabler/icons-react";

/**
 * The audit status, in the wording agreed for public use. December 2026:
 * Zealynx's final report (7 Dec 2026) is in; the badge is the short form and
 * AUDIT_SUMMARY the long form. The report reviewed the contracts' source, not
 * this interface or any deployment, so neither line claims more than that.
 * AUDIT_REPORT_URL points at the backend's audit-fixes branch until the merge
 * to main, then at main.
 */
export const AUDIT_STATUS = "Audited by Zealynx · December 2026";
export const AUDIT_SUMMARY =
  "Audited by Zealynx (December 2026): no Critical or High findings, and all 16 findings addressed at source level.";
export const AUDIT_REPORT_URL =
  "https://github.com/jsteele111/covenza-backend/blob/audit-fixes/audits/Zealynx-2026-12-07-Final.pdf";

export function AuditBadge({ style }) {
  return (
    <span className="audit-badge" style={style}>
      <IconShieldCheck size={15} aria-hidden="true" />
      {AUDIT_STATUS}
    </span>
  );
}
