
const BASE = process.env.OC_URL || "http://127.0.0.1:8800";

export interface ApprovalRequest {
  id: string;
  reason: string;
  code: string;
  piece: string | null;
}

export function approvalFromEvent(ev: any): ApprovalRequest {
  return {
    id: String(ev.id ?? ""),
    reason: String(ev.reason ?? "").replace(/\s+/g, " ").trim(),
    code: String(ev.code ?? ""),
    piece: ev.piece ?? null,
  };
}

export async function postApprove(id: string, ok: boolean): Promise<void> {
  const r = await fetch(`${BASE}/api/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ok }),
  });
  if (!r.ok) throw new Error(String(r.status));
}

