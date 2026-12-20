// Vercel rewrites only the multipart endpoints to this function. Never forward
// arbitrary paths, cookies, destinations, storage object names or client headers.
const limit = 5 * 1024 * 1024;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, userid, content-type",
  "Access-Control-Allow-Methods": "POST,PATCH,OPTIONS",
};
function error(status: number, message: string) {
  return Response.json({ code: status, message }, { status, headers: cors });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const match = new URL(req.url).pathname.match(
    /^\/(trustify(?:-stage)?-uploads)(\/v1\/.+)$/,
  );
  if (!match) return error(404, "Không tìm thấy đường dẫn");
  const [, name, path] = match;
  const stage = name === "trustify-stage-uploads";
  const verify = path === "/v1/nft/verify-file";
  const post = verify ||
    /^\/v1\/(notarization\/(upload-files|approve-signature-by-user)|session\/(upload-session-document\/[a-f\d]{24}|approve-signature-session-by-user))$/i
      .test(path);
  const patch =
    /^\/v1\/(notarization\/forwardDocumentStatus|session\/forward-session-status)\/[a-f\d]{24}$/i
      .test(path);
  if (!(post && req.method === "POST" || patch && req.method === "PATCH")) {
    return error(404, "Không tìm thấy đường dẫn");
  }
  const env = (key: string) =>
    Deno.env.get((stage ? "TF_STAGE_" : "TF_") + key);
  const origin = env("ORIGIN"), secret = env("SECRET"), bucket = env("BUCKET");
  if (!origin || !secret || !bucket) return error(503, "Chưa thể tải tệp lên");
  const headers = new Headers({
    "x-trustify-upload": secret,
    "content-type": "application/json",
  });
  if (stage) headers.set("x-vercel-protection-bypass", env("BYPASS") || "");
  for (const key of ["authorization", "userid"]) {
    const value = req.headers.get(key);
    if (value) headers.set(key, value);
  }
  const store = Deno.env.get("SUPABASE_URL") + "/storage/v1/object/" + bucket;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const storage = { apikey: key, Authorization: "Bearer " + key };
  const temp: string[] = [];
  try {
    if (!verify) {
      const access = await fetch(origin + "/internal/authorize", {
        headers,
        method: "POST",
        redirect: "error",
      });
      if (!access.ok) {
        return error(access.status, "Vui lòng đăng nhập để tải tệp lên");
      }
    }
    if (!req.headers.get("content-type")?.startsWith("multipart/form-data")) {
      return error(400, "Vui lòng chọn tệp");
    }
    if (Number(req.headers.get("content-length")) > 32 * 1024 * 1024) {
      return error(413, "Vui lòng chia nhỏ lần tải lên");
    }
    const form = await req.formData();
    const fields: Record<string, string> = Object.create(null);
    const parts = [];
    let total = 0;
    for (const [fieldname, file] of form.entries()) {
      if (typeof file === "string") {
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(fieldname)) {
          return error(400, "Trường dữ liệu không hợp lệ");
        }
        fields[fieldname] = file;
        continue;
      }
      total += file.size;
      if (file.size > limit || total > 30 * 1024 * 1024) {
        return error(413, "Mỗi tệp tối đa 5 MB. Mỗi lần tải lên tối đa 30 MB.");
      }
      if (
        !/\.(pdf|docx?|png|jpe?g)$/i.test(file.name) ||
        /[\/\\\x00-\x1f]/.test(file.name)
      ) return error(400, "Tệp không hợp lệ");
      const part = {
        fieldname,
        originalname: file.name,
        mimetype: file.type,
        size: file.size,
        encoding: "7bit",
      };
      if (verify) {
        // Verification never writes a copy to storage.
        const digest = await crypto.subtle.digest(
          "SHA-256",
          await file.arrayBuffer(),
        );
        const hash = Array.from(
          new Uint8Array(digest),
          (v) => v.toString(16).padStart(2, "0"),
        ).join("");
        parts.push({ ...part, hash });
      } else {
        const id = crypto.randomUUID();
        temp.push("relay/" + id);
        const saved = await fetch(store + "/relay/" + id, {
          method: "POST",
          headers: { ...storage, "Content-Type": "application/octet-stream" },
          body: file,
          redirect: "error",
        });
        if (!saved.ok) return error(502, "Chưa thể lưu tệp. Vui lòng thử lại.");
        await saved.body?.cancel();
        parts.push({ ...part, id });
      }
    }
    const result = await fetch(origin + path, {
      headers,
      method: req.method,
      redirect: "error",
      body: JSON.stringify({ fields, parts }),
    });
    return new Response(result.body, {
      status: result.status,
      headers: {
        ...cors,
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return error(502, "Chưa thể xử lý tệp. Vui lòng thử lại.");
  } finally {
    if (temp.length) {
      const cleaned = await fetch(store, {
        method: "DELETE",
        headers: { ...storage, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: temp }),
        redirect: "error",
      }).catch(() => null);
      if (!cleaned?.ok) console.error("Temporary upload cleanup failed");
    }
  }
});
