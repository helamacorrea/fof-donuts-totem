import { randomBytes, randomUUID, createHash } from "node:crypto";
import { createServer } from "node:http";
import fs from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";
import open from "open";

const ISSUER = "https://auth.openai.com";
const RESOURCE = "https://api.openai.com/v1";
const REDIRECT = "http://127.0.0.1:1455/auth/callback";

const DIR = join(homedir(), ".ana-auth");
const FILE = join(DIR, "credentials.json");

const random = () => randomBytes(32).toString("base64url");

async function readCredentials() {
    try {
        return JSON.parse(await fs.readFile(FILE, "utf8"));
    } catch (error) {
        if (error.code === "ENOENT") return {};
        throw error;
    }
}

async function saveCredentials(data) {
    await fs.mkdir(DIR, { recursive: true, mode: 0o700 });
    await fs.writeFile(FILE + ".tmp", JSON.stringify(data), {
        mode: 0o600
    });
    await fs.rename(FILE + ".tmp", FILE);
}

async function requestToken(params) {
    const response = await fetch(
        `${ISSUER}/api/accounts/oauth/token`,
        {
            method: "POST",
            body: new URLSearchParams({
                ...params,
                resource: RESOURCE
            }),
            signal: AbortSignal.timeout(30000)
        }
    );

    if (!response.ok) {
        throw new Error(`OAuth: HTTP ${response.status}`);
    }

    const tokens = await response.json();

    if (!tokens.scope?.split(" ").includes("chatgpt.tokens.use.direct")) {
        throw new Error("Uso da assinatura não autorizado");
    }

    if (!tokens.access_token || !tokens.refresh_token ||
        !Number.isFinite(tokens.expires_in)) {
        throw new Error("Credenciais incompletas");
    }

    return {
        ...tokens,
        expires_at: Date.now() + tokens.expires_in * 1000
    };
}

export async function login(onUrl) {
    const saved = await readCredentials();

    const hostId = saved.hostId || `urn:uuid:${randomUUID()}`;
    await saveCredentials({ ...saved, hostId });

    const state = random();
    const nonce = random();
    const verifier = random();

    const challenge = createHash("sha256")
        .update(verifier)
        .digest("base64url");

    const url = new URL(`${ISSUER}/api/accounts/authorize`);

    url.search = new URLSearchParams({
        client_id: saved.client_id || "dynamic_agent_client",
        ext_agent_host_id: hostId,
        response_type: "code",
        redirect_uri: REDIRECT,
        scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        resource: RESOURCE,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: "S256"
    });

    if (!saved.client_id) {
        url.searchParams.set("agent_name_hint", "Ana FOF Donuts");
    }

    const callback = await new Promise((resolve, reject) => {
        const server = createServer((req, res) => {
            const callback = new URL(req.url, REDIRECT);

            if (callback.pathname !== "/auth/callback") {
                res.writeHead(404).end();
                return;
            }

            const params = callback.searchParams;

            if (params.get("state") !== state) {
                res.writeHead(400).end("State inválido");
                return;
            }

            if (params.has("error") || !params.get("code")) {
                res.end("Login não autorizado.");
                finish(new Error("Login não autorizado"));
                return;
            }

            res.end("Autorização recebida. Volte à Ana.");
            finish(null, params);
        });

        const timer = setTimeout(() => {
            finish(new Error("Tempo de login esgotado"));
        }, 300000);

        function finish(error, value) {
            clearTimeout(timer);
            server.close();
            error ? reject(error) : resolve(value);
        }

        server.once("error", error => finish(error));

        server.listen(1455, "127.0.0.1", () => {
            if (onUrl) onUrl(url.toString());
            else open(url.toString()).catch(error => finish(error));
        });
    });

    const clientId = callback.get("client_id") || saved.client_id;

    if (!clientId || clientId === "dynamic_agent_client" ||
        (saved.client_id && clientId !== saved.client_id)) {
        throw new Error("Client ID inválido");
    }

    const tokens = await requestToken({
        grant_type: "authorization_code",
        client_id: clientId,
        code: callback.get("code"),
        code_verifier: verifier,
        redirect_uri: REDIRECT
    });

    const jwks = createRemoteJWKSet(
        new URL(`${ISSUER}/.well-known/jwks.json`)
    );

    const { payload } = await jwtVerify(tokens.id_token, jwks, {
        issuer: ISSUER,
        audience: clientId,
        algorithms: ["RS256"],
        requiredClaims: ["sub", "exp", "nonce"]
    });

    if (payload.nonce !== nonce ||
        (saved.subject && saved.subject !== payload.sub)) {
        throw new Error("Identidade inválida");
    }

    await saveCredentials({
        ...tokens,
        client_id: clientId,
        subject: payload.sub,
        hostId
    });

    return tokens.access_token;
}

export function startLogin() {
    return new Promise((resolve, reject) => {
        login(resolve).catch(reject);
    });
}

let refresh;

export async function getAccessToken({ interactive = true } = {}) {
    const saved = await readCredentials();

    if (!saved.access_token) {
        return interactive ? login() : null;
    }

    if (Date.now() < saved.expires_at - 60000) {
        return saved.access_token;
    }

    refresh ??= (async () => {
        const tokens = await requestToken({
            grant_type: "refresh_token",
            client_id: saved.client_id,
            refresh_token: saved.refresh_token
        });

        await saveCredentials({ ...saved, ...tokens });
        return tokens.access_token;
    })().finally(() => { refresh = null; });

    return refresh;
}

export async function getStatus() {
    try {
        return { connected: Boolean(await getAccessToken({ interactive: false })) };
    } catch {
        return { connected: false };
    }
}
