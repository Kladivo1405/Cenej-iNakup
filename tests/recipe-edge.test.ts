// deno test --allow-env tests/recipe-edge.test.ts
import assert from "node:assert/strict";
const serve = Deno.serve;
Object.assign(Deno, { serve: () => {} });
const { handle, extract, allowed } = await import(
  "../supabase/functions/read-recipe/index.ts"
);
Deno.serve = serve;

Deno.test("Ingredients from JSON-LD or visible text", () => {
  assert.equal(
    extract(
      '<script type="application/ld+json">{"@graph":[{"name":"Kruh","recipeIngredient":["500 g moke","sol"]}]}</script>',
    ),
    "Kruh\n500 g moke\nsol",
  );
  assert.equal(
    extract("<nav>Oglas</nav>Sestavine <b>moka</b><script>noise</script>"),
    "Sestavine moka",
  );
  assert(!allowed(new URL("https://okusno.je.example.org/")));
  assert(!allowed(new URL("https://okusno.je@localhost/")));
});

Deno.test("Authentication, quota, redirect boundary and AI inputs", async () => {
  const original = globalThis.fetch;
  const env = Deno.env.get;
  Deno.env.get = () => "test";
  let quota = true, redirect = true;
  const calls: Record<string, string>[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/auth/v1/user")) {
      return Response.json({ id: "aaaaaaaa-0000-0000-0000-000000000000" });
    }
    if (url.endsWith("/reserve_receipt_read")) return Response.json(quota);
    if (url === "https://okusno.je/test") {
      return redirect
        ? Response.redirect("https://localhost/")
        : new Response("<h1>Test</h1>moka", {
          headers: { "Content-Type": "text/html" },
        });
    }
    assert.equal(url, "https://api.openai.com/v1/responses");
    const data = JSON.parse(String(init?.body));
    calls.push(data.input[0].content[0]);
    const text = JSON.stringify({
      title: "Test",
      ingredients: [{ name: "Moka", amount: "2 g" }],
    });
    return Response.json({
      status: "completed",
      output: [{ content: [{ type: "output_text", text }] }],
    });
  };
  try {
    const request = (body: BodyInit, type = "application/json") =>
      handle(
        new Request("https://example.org/", {
          method: "POST",
          headers: { Authorization: "Bearer test", "content-type": type },
          body,
        }),
      );
    const url = JSON.stringify({ url: "https://okusno.je/test" });
    assert.equal(
      (await handle(new Request("https://example.org/", { method: "POST" })))
        .status,
      401,
    );
    assert.equal((await request(url)).status, 422);
    redirect = false;
    quota = false;
    assert.equal((await request(url)).status, 429);
    quota = true;
    assert.equal((await request(url)).status, 200);
    assert.equal((await request('{"text":"2 g moke"}')).status, 200);
    assert.equal(
      (await request(new Uint8Array([255, 216, 255]), "image/jpeg")).status,
      200,
    );
    assert.equal(calls[0].text, "Test moka");
    assert.equal(calls[1].text, "2 g moke");
    assert.match(calls[2].image_url, /^data:image\/jpeg;base64,/);
  } finally {
    globalThis.fetch = original;
    Deno.env.get = env;
  }
});
