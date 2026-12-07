import { createHash, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";

// 持ち主の秘密のリンク: ログインの手間なしで、持ち主(1人)の会社を開く・Claude からつなぐための鍵。
// コードには鍵とメールアドレスそのものは置かず、SHA-256 のハッシュだけを置く(リポジトリが公開でも鍵はわからない)。
// 鍵の形は「自分のAIからつなぐ」と同じ(mcp_ + 32文字)なので、/api/mcp/<鍵> でもそのまま使える。
// 止めたいときは「AIの設定」→「自分のAIからつなぐ」の一覧から「持ち主の秘密のリンク」を削除する(ログインのリンクも使えなくなる)。
// 環境変数 OWNER_SECRET_HASH・OWNER_EMAIL_HASH があればそちらを使う(鍵を変えたいとき・試すとき)
const OWNER_SECRET_HASH = process.env.OWNER_SECRET_HASH || "8fb8ecd9f07ab21cd68140ed579cb2e0ea68995f1e6424826303a2a2b3f97f40";
const OWNER_EMAIL_HASH = process.env.OWNER_EMAIL_HASH || "04b339133332f79091b0c01a71ab2d41bd5a704954c02cf7b8fb5eb6067ed688";
export const OWNER_TOKEN_NAME = "持ち主の秘密のリンク";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function isOwnerSecret(token: string | null | undefined) {
  if (!token || token.length > 100) return false;
  const a = Buffer.from(sha256(token), "hex");
  const b = Buffer.from(OWNER_SECRET_HASH, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// 持ち主のアカウントと、管理者として入っている会社(いちばん古いもの)
export async function findOwner() {
  const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE encode(sha256(convert_to(lower(email), 'UTF8')), 'hex') = ${OWNER_EMAIL_HASH} LIMIT 1`;
  if (!rows.length) return null;
  const member = await prisma.companyMember.findFirst({ where: { userId: rows[0].id, active: true, role: "ADMIN" }, orderBy: { createdAt: "asc" }, select: { companyId: true } });
  if (!member) return null;
  return { userId: rows[0].id, companyId: member.companyId };
}

// 秘密のリンクを「自分のAIからつなぐ」の鍵として登録しておく(一覧に出て、削除すれば止められる)。
// 削除されていたら null(ログインのリンクも使えない)
export async function ensureOwnerToken(token: string) {
  const owner = await findOwner();
  if (!owner) return null;
  const tokenHash = sha256(token);
  const row = await prisma.mcpToken.upsert({
    where: { tokenHash },
    update: {},
    create: { companyId: owner.companyId, userId: owner.userId, name: OWNER_TOKEN_NAME, tokenHash, prefix: token.slice(0, 8) },
  });
  if (row.revokedAt) return null;
  return { ...owner, tokenId: row.id };
}
