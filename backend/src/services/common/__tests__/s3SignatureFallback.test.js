import test from "node:test";
import assert from "node:assert/strict";
import s3Service from "../s3.service.js";

const signatureKey = "users/signatures/test-signature.jpeg";

const withUnavailableS3 = async (run) => {
  const originalClient = s3Service._client;
  const originalBucketName = s3Service._bucketName;
  const originalFetch = globalThis.fetch;
  s3Service._bucketName = "test-bucket";
  s3Service._client = { send: async () => { throw new Error("S3 unavailable"); } };
  try {
    await run();
  } finally {
    s3Service._client = originalClient;
    s3Service._bucketName = originalBucketName;
    globalThis.fetch = originalFetch;
  }
};

test("getFile loads a public signature from the configured bucket", async () => {
  await withUnavailableS3(async () => {
    const imageBytes = Uint8Array.from([255, 216, 255]);
    const expectedUrl = s3Service._resolvePublicUrl(signatureKey);
    globalThis.fetch = async (url) => {
      assert.equal(url, expectedUrl);
      return new Response(imageBytes, {
        headers: { "content-type": "image/jpeg" },
      });
    };

    const file = await s3Service.getFile(signatureKey);
    assert.deepEqual(file.buffer, Buffer.from(imageBytes));
    assert.equal(file.contentType, "image/jpeg");
  });
});

test("getFileStream returns the public signature bytes", async () => {
  await withUnavailableS3(async () => {
    globalThis.fetch = async () => new Response("image", {
      headers: { "content-type": "image/png" },
    });

    const file = await s3Service.getFileStream(signatureKey);
    const chunks = [];
    for await (const chunk of file.stream) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(), "image");
    assert.equal(file.contentLength, 5);
  });
});

test("public fallback rejects external hosts and non-signature keys", async () => {
  await withUnavailableS3(async () => {
    let fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls += 1; };
    assert.equal(
      s3Service._resolvePublicUrl(
        "https://other.example/users/signatures/test-signature.jpeg",
      ),
      "",
    );
    assert.equal(s3Service._resolvePublicUrl("backups/private.zip"), "");
    await assert.rejects(
      s3Service.getFile("https://other.example/users/signatures/test-signature.jpeg"),
      /Failed to load file/,
    );
    assert.equal(fetchCalls, 0);
  });
});
