#!/usr/bin/env node
// Regression check: a Rune study session resumes after a browser refresh, on the same card, with its ratings and clock kept
// Usage: GRIMOIRE_API_KEY=grm_xxx node scripts/regress-rune-study-refresh.mjs [firefox|chromium] [deck|collection]
// NOTE: Runs only as the test account agent-test@grimoire.local, and deletes only the deck and collection it creates
import { firefox, chromium } from 'playwright';
import { Until, UntilInPage } from './wait-for.mjs';

const BASE = process.env.GRIMOIRE_BASE || 'http://localhost:3000';
const KEY = process.env.GRIMOIRE_API_KEY;
if (!KEY) {
  console.error('Missing GRIMOIRE_API_KEY env var.');
  process.exit(2);
}
const engine = process.argv[2] === 'chromium' ? chromium : firefox;
const isCollection = process.argv[3] === 'collection';

let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
};

const api = async (method, path, body) => {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { "X-API-Key": KEY, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000), // Fail a request the server never answers
  });
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
};

// Refuse to run as any account but the test account
const me = await api("GET", "/api/users/me");
if (me.email !== "agent-test@grimoire.local") {
  console.error(`Key belongs to '${me.email}', not the test account`);
  process.exit(2);
}

const deck = await api("POST", "/modules/rune/api/decks", { name: `regress refresh ${Date.now()}` });
let collectionId = null;
let browser = null;
try {
  browser = await engine.launch();
  for (let i = 1; i <= 4; i++) await api("POST", `/modules/rune/api/decks/${deck.id}/cards`, { front: `Question ${i}`, back: `Answer ${i}` });
  if (isCollection) collectionId = (await api("POST", "/modules/rune/api/collections", { name: `regress refresh ${Date.now()}`, deckIds: [deck.id] })).id;

  const page = await (await browser.newContext({ extraHTTPHeaders: { "X-API-Key": KEY } })).newPage();
  const goodCount = () => page.$$eval(".flashcard-progress-segment-good", (segments) => segments.length);
  const shownFront = () => page.locator(".flashcard-container .flashcard-face-scroll").first().innerText();
  const savedSession = () => page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("rune-study-session:"));
    return key ? JSON.parse(sessionStorage.getItem(key)) : null;
  });

  // Count the ratings and the session completion the server has answered
  let reviewsAnswered = 0;
  let isCompletionAnswered = false;
  page.on("response", (response) => {
    if (!response.url().endsWith("/study/review")) return;
    if (response.request().method() === "POST") reviewsAnswered++;
    if (response.request().method() === "PUT") isCompletionAnswered = true;
  });

  const activeIndex = () => page.$$eval(".flashcard-progress-segment", (segments) => segments.findIndex((s) => s.classList.contains("flashcard-progress-segment-active")));

  // Rate the shown card good, then wait for the next card or the end of the session
  const rateGood = async () => {
    const ratedIndex = await activeIndex();
    await page.click(".flashcard-container");
    await page.click("button:has-text('GOOD')");
    await UntilInPage(page, (previous) => {
      const segments = [...document.querySelectorAll(".flashcard-progress-segment")];
      const shown = segments.findIndex((s) => s.classList.contains("flashcard-progress-segment-active"));
      return [...document.querySelectorAll("h2")].some((h) => h.textContent === "Session Complete") || (shown !== -1 && shown !== previous);
    }, ratedIndex, `the card after card ${ratedIndex + 1} or Session Complete`);
  };

  // Wait for the deck or collection page to show its study view or its start button
  const waitForStudyOrStart = () => page.locator(".flashcard-container").or(page.getByText("Start Study Session")).first().waitFor({ timeout: 30000 });

  // Rate one card, then refresh once its review is sent and the next card's place is saved
  await page.goto(`${BASE}/modules/rune/ui/${collectionId ? `collections/${collectionId}` : `decks/${deck.id}`}`, { waitUntil: "domcontentloaded" });
  await page.click("text=Start Study Session", { timeout: 30000 });
  await page.waitForSelector(".flashcard-container");
  await rateGood();
  await Until(() => reviewsAnswered === 1, "the first rating to be answered", 30000);
  await Until(async () => {
    const saved = await savedSession();
    return new URL(page.url()).searchParams.get("card") === saved?.currentCardId && saved.queue.some((c) => c.rating !== null);
  }, "the next card and the rating to be saved for a refresh");
  const cardBefore = new URL(page.url()).searchParams.get("card");
  const frontBefore = await shownFront();
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForStudyOrStart();

  const isResumed = await page.locator(".flashcard-container").isVisible();
  check("study view is open after a refresh", isResumed);
  const frontAfter = isResumed ? await page.locator(".flashcard-container .flashcard-face-scroll").first().innerText() : null;
  check("same card is shown after a refresh", frontAfter === frontBefore && new URL(page.url()).searchParams.get("card") === cardBefore, `${frontBefore} -> ${frontAfter}`);
  check("rating given before the refresh is kept", isResumed && (await goodCount()) === 1);
  if (!isResumed) throw new Error("Session was not resumed; skipping the rest");

  // Finish the session, then check it was recorded as one session and is not resumed again
  for (let i = 0; i < 6 && !(await page.getByText("Session Complete").isVisible()); i++) await rateGood();
  await page.waitForSelector("text=Session Complete", { timeout: 10000 });
  await Until(() => reviewsAnswered === 4 && isCompletionAnswered, "all four ratings and the session completion to be answered", 30000);
  const sessions = await api("GET", `/modules/rune/api/decks/${deck.id}/study/sessions`);
  check("one session holds all four reviews", sessions.length === 1 && sessions[0].reviews === 4, JSON.stringify(sessions.map((s) => s.reviews)));
  check("session is completed", !!sessions[0]?.completed_at);
  await api("POST", `/modules/rune/api/decks/${deck.id}/cards`, { front: "Question 5", back: "Answer 5" }); // Give the next session a due card
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForStudyOrStart();
  check("finished session is not resumed", !(await page.locator(".flashcard-container").isVisible()));

  // Start a new session and check its clock starts now, not at the finished session's start
  const startClickedAt = Date.now();
  await page.click("text=Start Study Session");
  await page.waitForSelector(".flashcard-container");
  await UntilInPage(page, () => Object.keys(sessionStorage).some((k) => k.startsWith("rune-study-session:")), null, "the new session to be saved for a refresh");
  const savedStartedAt = (await savedSession())?.startedAt ?? null;
  check("new session starts its own clock", savedStartedAt !== null && savedStartedAt >= startClickedAt - 5000, String(savedStartedAt && startClickedAt - savedStartedAt));
} catch (error) {
  console.log(`FAIL ${error.message}`);
  failures++;
} finally {
  await browser?.close();
  if (collectionId) await api("DELETE", `/modules/rune/api/collections/${collectionId}`);
  await api("DELETE", `/modules/rune/api/decks/${deck.id}`);
}

process.exit(failures ? 1 : 0);
