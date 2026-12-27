import OpenAI from "openai";
import { getAccessToken } from "./auth.js";

export async function getClient() {
    return new OpenAI({
        apiKey: await getAccessToken(),
        baseURL: "https://api.openai.com/v1",
        maxRetries: 0
    });
}