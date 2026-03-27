/**
 * Daily.co REST API — create meeting rooms for teleconsultation.
 * Docs: https://docs.daily.co/reference/rest-api
 */
export async function createDailyRoom(params: {
  name: string;
  privacy?: "private" | "public";
  properties?: Record<string, unknown>;
}): Promise<{ name: string; url: string } | null> {
  const apiKey = process.env.DAILY_API_KEY;
  const domain = process.env.DAILY_DOMAIN;
  if (!apiKey || !domain) {
    return null;
  }
  const res = await fetch("https://api.daily.co/v1/rooms", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: params.name,
      privacy: params.privacy ?? "private",
      properties: params.properties ?? { exp: Math.floor(Date.now() / 1000) + 3600 * 2 },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Daily API error: ${res.status} ${text}`);
  }
  const data = (await res.json()) as { name: string; url: string };
  return { name: data.name, url: data.url };
}
