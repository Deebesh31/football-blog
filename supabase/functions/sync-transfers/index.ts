const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

function sameSecret(actual: string, expected: string): boolean {
  const length = Math.max(actual.length, expected.length);
  let difference = actual.length ^ expected.length;
  for (let i = 0; i < length; i += 1) {
    difference |= (actual.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function clean(value: unknown, maxLength = 120): string {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, maxLength);
}

function dateOnly(value: unknown): string {
  const match = String(value ?? "").match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return "";
  const date = new Date(`${match[1]}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === match[1] ? match[1] : "";
}

function numericId(value: unknown): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function supabaseApiCredentials(): { apiKey: string; authorization: string } {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}") as Record<string, unknown>;
    if (typeof keys.default === "string") return { apiKey: keys.default, authorization: "" };
  } catch {
    // Fall back to the legacy variable used by older Supabase projects.
  }
  const legacyServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  return { apiKey: legacyServiceRoleKey, authorization: legacyServiceRoleKey ? `Bearer ${legacyServiceRoleKey}` : "" };
}

async function stableId(parts: string[]): Promise<string> {
  const bytes = new TextEncoder().encode(parts.join("|"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function collectTransfers(response: unknown[], cutoff: string) {
  const records = new Map<string, Record<string, unknown>>();
  for (const playerRecord of response) {
    const player = (playerRecord as { player?: Record<string, unknown> }).player ?? {};
    const playerId = numericId(player.id);
    const playerName = clean(player.name);
    if (!playerName) continue;

    const transfers = (playerRecord as { transfers?: unknown[] }).transfers ?? [];
    for (const entry of transfers) {
      const transfer = entry as {
        date?: unknown;
        type?: unknown;
        teams?: { out?: Record<string, unknown>; in?: Record<string, unknown> };
      };
      const transferDate = dateOnly(transfer.date);
      const fromTeam = transfer.teams?.out ?? {};
      const toTeam = transfer.teams?.in ?? {};
      const toTeamName = clean(toTeam.name);
      if (!transferDate || transferDate < cutoff || !toTeamName) continue;

      const fromTeamName = clean(fromTeam.name);
      const keyParts = [
        playerId ? `player:${playerId}` : `player:${playerName.toLowerCase()}`,
        transferDate,
        numericId(fromTeam.id) ? `from:${fromTeam.id}` : `from:${fromTeamName.toLowerCase()}`,
        numericId(toTeam.id) ? `to:${toTeam.id}` : `to:${toTeamName.toLowerCase()}`,
      ];
      const id = keyParts.join("|");
      records.set(id, {
        id: "",
        player_id: playerId,
        player_name: playerName,
        from_team_id: numericId(fromTeam.id),
        from_team_name: fromTeamName,
        to_team_id: numericId(toTeam.id),
        to_team_name: toTeamName,
        transfer_date: transferDate,
        transfer_type: clean(transfer.type, 80),
        transfer_fee: clean((transfer as { fee?: unknown }).fee, 80),
        source: "API-Football",
        updated_at: new Date().toISOString(),
        __key: id,
      });
    }
  }
  return records;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Use POST to run the transfer sync." }, 405);

  const expectedToken = Deno.env.get("TRANSFER_SYNC_TOKEN") ?? "";
  if (!expectedToken || !sameSecret(request.headers.get("x-sync-token") ?? "", expectedToken)) {
    return json({ error: "Unauthorized." }, 401);
  }

  const apiKey = Deno.env.get("API_FOOTBALL_KEY") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseCredentials = supabaseApiCredentials();
  if (!apiKey || !supabaseUrl || !supabaseCredentials.apiKey) return json({ error: "Transfer sync is missing server configuration." }, 503);

  const supabaseBase = supabaseUrl.replace(/\/$/, "");
  const restHeaders = {
    apikey: supabaseCredentials.apiKey,
    ...(supabaseCredentials.authorization ? { authorization: supabaseCredentials.authorization } : {}),
    "content-type": "application/json",
  };
  const restRequest = async (table: string, options: RequestInit = {}) => {
    const result = await fetch(`${supabaseBase}/rest/v1/${table}`, {
      ...options,
      headers: { ...restHeaders, ...(options.headers ?? {}) },
    });
    if (!result.ok) {
      const detail = (await result.text()).slice(0, 600);
      console.error(`Supabase transfer write failed (${result.status}): ${detail}`);
      throw new Error(`Supabase transfer write failed with status ${result.status}.`);
    }
    return result;
  };

  try {
    const cutoffDate = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const upstream = await fetch("https://v3.football.api-sports.io/transfers", {
      headers: { "x-apisports-key": apiKey, accept: "application/json" },
      signal: AbortSignal.timeout(25000),
    });
    if (!upstream.ok) throw new Error(`API-Football returned status ${upstream.status}.`);

    const payload = await upstream.json() as { response?: unknown[]; errors?: unknown };
    const providerErrors = payload.errors;
    const hasProviderErrors = Array.isArray(providerErrors)
      ? providerErrors.length > 0
      : Boolean(providerErrors && typeof providerErrors === "object" && Object.keys(providerErrors).length > 0);
    if (hasProviderErrors) throw new Error("API-Football reported a transfer request error.");
    if (!Array.isArray(payload.response)) throw new Error("API-Football returned an unexpected transfer response.");

    const mapped = collectTransfers(payload.response, cutoffDate);
    const rows: Record<string, unknown>[] = [];
    for (const record of mapped.values()) {
      const key = String(record.__key);
      delete record.__key;
      record.id = await stableId([key]);
      rows.push(record);
    }

    for (let offset = 0; offset < rows.length; offset += 200) {
      const batch = rows.slice(offset, offset + 200);
      await restRequest("transfer_wire?on_conflict=id", {
        method: "POST",
        headers: { prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(batch),
      });
    }

    const cleanupUrl = new URL(`${supabaseBase}/rest/v1/transfer_wire`);
    cleanupUrl.searchParams.set("transfer_date", `lt.${cutoffDate}`);
    await restRequest(cleanupUrl.pathname + cleanupUrl.search, { method: "DELETE", headers: { prefer: "return=minimal" } });

    const lastSuccessAt = new Date().toISOString();
    await restRequest("transfer_wire_sync?on_conflict=id", {
      method: "POST",
      headers: { prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify([{ id: "api-football", last_success_at: lastSuccessAt, records_seen: rows.length }]),
    });

    return json({ ok: true, source: "API-Football", recordsSeen: rows.length, lastSuccessAt });
  } catch (error) {
    console.error("Transfer sync failed:", error instanceof Error ? error.message : "Unknown error.");
    return json({ error: "Transfer sync failed. Check the function logs." }, 502);
  }
});
