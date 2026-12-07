import { NextResponse } from "next/server";
import { createSession } from "@/lib/auth/session";
import { ensureOwnerToken, isOwnerSecret } from "@/lib/auth/ownerLink";
import { audit } from "@/lib/audit";

// 持ち主の秘密のリンク: 開くだけでログインして、ダッシュボードへ。違う鍵・止めた鍵は「見つかりません」
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  const notFound = () => new NextResponse("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
  if (!isOwnerSecret(secret)) return notFound();
  const owner = await ensureOwnerToken(secret);
  if (!owner) return notFound();
  await createSession(owner.userId, owner.companyId);
  await audit("秘密のリンクでログイン", "").catch(() => null);
  const res = NextResponse.redirect(new URL("/", request.url));
  res.headers.set("cache-control", "no-store");
  res.headers.set("referrer-policy", "no-referrer");
  return res;
}
