/* ============================================================
   BMAINQUEST - LIVE RACE COACH
   Team: Peace N Love
   File: js/race-coach.js
============================================================ */

(function () {
    "use strict";

    const Marathon = window.BMainQuestMarathon;
    const Runs = window.BMQRunData;

    if (!Marathon || !Runs)
        return;

    // Enable only after the updated Edge Function is deployed.
    const STRATEGY_BACKEND_ENABLED = true;

    const EDGE_FUNCTION = "ai-coach";

    const SETTINGS_REFRESH_MS = 30000;
    const SETTINGS_MAX_AGE_MS = 60000;

    const MIN_VOICE_INTERVAL_MS = 45000;

    const MAX_SEGMENTS = 10;

    const MIN_TARGET_SPEED_KMH = 3;
    const MAX_TARGET_SPEED_KMH = 20;

    const $ = id => document.getElementById(id);

    const el = {
        strategyBadge: $("strategy-badge"),
        strategyContent: $("strategy-content"),
        strategyFeedback: $("strategy-feedback"),

        generate: $("btn-generate-strategy"),
        load: $("btn-load-strategy"),
        activate: $("btn-activate-strategy"),
        clear: $("btn-clear-strategy"),

        distance: $("strategy-distance"),
        estimate: $("strategy-estimate"),
        pace: $("strategy-pace"),
        summary: $("strategy-summary"),
        table: $("strategy-table-body"),
        createdAt: $("strategy-created-at"),

        coachBadge: $("coach-badge"),
        coachMessage: $("coach-message"),
        liveContent: $("coach-live-content"),

        segmentName: $("coach-segment-name"),
        segmentRange: $("coach-segment-range"),

        currentSpeed: $("coach-current-speed"),
        targetSpeed: $("coach-target-speed"),
        targetPace: $("coach-target-pace"),
        nextSegment: $("coach-next-segment"),

        speedDifference: $("coach-speed-difference"),
        speedMeter: $("coach-speed-meter"),
        speedFill: $("coach-speed-fill"),

        nextInstruction: $("coach-next-instruction"),

        voiceEnabled: $("coach-voice-enabled"),
        voiceTest: $("btn-test-voice"),
        voiceStatus: $("coach-voice-status"),

        stopCoach: $("btn-stop-coach")
    };

    const UUID =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


    // ========================================================
    // 1. STATE
    // ========================================================

    const state = {
        plan: null,
        active: false,

        busy: false,
        settingsBusy: null,

        privacy: null,
        preferences: null,
        settingsCheckedAt: 0,

        contextKey: null,
        lastPhase: null,
        contextVersion: 0,

        metrics: null,

        segmentIndex: -1,
        lastAdviceKey: null,

        lastVoiceAt: 0,
        lastVoiceKey: null,

        pendingRequest: null,

        closed: false
    };


    // ========================================================
    // 2. FORMATTING
    // ========================================================

    function setText(element, value) {
        const message = String(value);

        if (element.textContent !== message)
            element.textContent = message;
    }

    function number(value, digits = 1) {
        return Number.isFinite(value)
            ? value.toLocaleString("sr-Latn-RS", {
                minimumFractionDigits: digits,
                maximumFractionDigits: digits
            })
            : "—";
    }

    function distanceLabel(meters) {
        return `${number(meters / 1000, 3)} km`;
    }

    function speedLabel(kmh) {
        return Number.isFinite(kmh)
            ? `${number(kmh, 1)} km/h`
            : "—";
    }

    function formatClock(seconds) {
        if (!Number.isFinite(seconds))
            return "—";

        const total = Math.max(0, Math.round(seconds));

        const pad = n =>
            String(n).padStart(2, "0");

        return (
            `${pad(Math.floor(total / 3600))}:` +
            `${pad(Math.floor(total % 3600 / 60))}:` +
            `${pad(total % 60)}`
        );
    }

    function paceLabel(speedKmh) {
        if (!Number.isFinite(speedKmh) || speedKmh <= 0)
            return "—";

        const seconds = Math.round(3600 / speedKmh);

        return (
            `${Math.floor(seconds / 60)}:` +
            `${String(seconds % 60).padStart(2, "0")} /km`
        );
    }

    function feedback(message, type = "") {
        setText(el.strategyFeedback, message);

        el.strategyFeedback.className = type
            ? `status ${type}`
            : "status";

        el.strategyFeedback.hidden = !message;
    }


    // ========================================================
    // 3. RACE CONTEXT
    // ========================================================

    function getContext() {
        return Marathon.getContext();
    }

    function contextKey(context) {
        return JSON.stringify([
            context.userId,
            context.marathonId,
            context.targetDistanceM
        ]);
    }

    function isReady(context = getContext()) {
        return Boolean(
            context.userId &&
            context.phase === "ready" &&
            !context.busy &&
            !state.closed
        );
    }

    function planMatchesContext() {
        if (!state.plan)
            return false;

        const context = getContext();

        return (
            state.plan.userId === context.userId &&
            state.plan.marathonId === context.marathonId &&
            state.plan.targetDistanceM === context.targetDistanceM
        );
    }

    function observeContext() {
        const context = getContext();

        const key = contextKey(context);

        if (key !== state.contextKey) {
            state.contextKey = key;
            state.contextVersion++;

            state.pendingRequest = null;

            clearPlan();

            feedback("");
        }

        if (context.phase !== state.lastPhase) {
            state.contextVersion++;

            state.lastPhase = context.phase;

            cancelVoice();

            state.lastAdviceKey = null;
        }

        return context;
    }


    // ========================================================
    // 4. PRIVACY AND PREFERENCES
    // ========================================================

    function settingsFresh() {
        return (
            state.settingsCheckedAt > 0 &&
            Date.now() - state.settingsCheckedAt
                <= SETTINGS_MAX_AGE_MS
        );
    }

    function personalizationAllowed() {
        const context = getContext();

        return Boolean(
            settingsFresh() &&
            context.personalizationAllowed &&
            state.privacy?.ai_personalization === true &&
            state.privacy?.training_data_collection === true
        );
    }

    function plansAllowed() {
        return (
            personalizationAllowed() &&
            state.preferences?.personalized_training_plans === true
        );
    }

    function paceGuidanceAllowed() {
        return (
            plansAllowed() &&
            state.preferences?.pace_guidance === true
        );
    }

    async function refreshSettings() {
        if (state.closed)
            return;

        if (state.settingsBusy)
            return state.settingsBusy;

        const userId = getContext().userId;

        if (!userId)
            return;

        state.settingsBusy = (async () => {
            try {
                const [privacy, preferences] =
                    await Promise.all([

                        Runs.readPrivacy(db, userId),

                        db
                            .from("coach_preferences")
                            .select(
                                "personalized_training_plans," +
                                "pace_guidance," +
                                "voice_instructions," +
                                "hydration_reminders," +
                                "feedback_frequency"
                            )
                            .eq("user_id", userId)
                            .maybeSingle()
                    ]);

                if (
                    state.closed ||
                    getContext().userId !== userId
                ) return;

                if (preferences.error)
                    throw preferences.error;

                state.privacy = privacy;
                state.preferences = preferences.data;
                state.settingsCheckedAt = Date.now();

            } catch {
                state.privacy = null;
                state.preferences = null;
                state.settingsCheckedAt = 0;
            }

            if (!plansAllowed())
                clearPlan();

            if (!paceGuidanceAllowed())
                stopGuidance();

            if (
                state.preferences?.voice_instructions !== true
            ) {
                el.voiceEnabled.checked = false;
                cancelVoice();
            }

        })().finally(() => {
            state.settingsBusy = null;

            renderControls();
            renderVoiceStatus();
        });

        renderControls();

        return state.settingsBusy;
    }


    // ========================================================
    // 5. VALIDATE STRATEGY
    //
    // Backend contract:
    //
    // strategy = {
    //   target_distance_m: 42195,
    //   summary: "...",
    //   segments: [
    //     {
    //       start_distance_m: 0,
    //       end_distance_m: 5000,
    //       target_speed_kmh: 9
    //     }
    //   ]
    // }
    // ========================================================

    function validateStrategy(raw, targetDistanceM) {
        if (
            !raw ||
            typeof raw !== "object" ||
            Array.isArray(raw) ||
            !Number.isInteger(targetDistanceM) ||
            targetDistanceM < 1 ||
            targetDistanceM > Runs.MAX_DISTANCE_M ||
            raw.target_distance_m !== targetDistanceM ||
            typeof raw.summary !== "string" ||
            raw.summary.length > 1500 ||
            !Array.isArray(raw.segments) ||
            raw.segments.length < 1 ||
            raw.segments.length > MAX_SEGMENTS
        ) {
            throw new Error("INVALID_STRATEGY");
        }

        let previousEnd = 0;

        const segments = raw.segments.map((segment, index) => {

            if (
                !segment ||
                !Number.isInteger(segment.start_distance_m) ||
                !Number.isInteger(segment.end_distance_m) ||
                segment.start_distance_m !== previousEnd ||
                segment.end_distance_m <= previousEnd ||
                segment.end_distance_m > targetDistanceM ||
                !Number.isFinite(segment.target_speed_kmh) ||
                segment.target_speed_kmh < MIN_TARGET_SPEED_KMH ||
                segment.target_speed_kmh > MAX_TARGET_SPEED_KMH
            ) {
                throw new Error("INVALID_STRATEGY_SEGMENT");
            }

            previousEnd = segment.end_distance_m;

            return Object.freeze({
                index: index + 1,

                start_distance_m:
                    segment.start_distance_m,

                end_distance_m:
                    segment.end_distance_m,

                target_speed_kmh:
                    segment.target_speed_kmh
            });
        });

        if (previousEnd !== targetDistanceM)
            throw new Error("INCOMPLETE_STRATEGY");

        return Object.freeze({
            target_distance_m: targetDistanceM,

            summary: raw.summary.trim(),

            segments: Object.freeze(segments)
        });
    }

    function acceptStrategy(row) {
        const context = getContext();

        if (
            !row ||
            !UUID.test(row.id ?? "") ||
            (row.marathon_id ?? null) !== context.marathonId ||
            row.target_distance_m !== context.targetDistanceM ||
            !Number.isFinite(Date.parse(row.created_at))
        ) {
            throw new Error("INVALID_STRATEGY_RESPONSE");
        }

        const strategy = validateStrategy(
            row.strategy,
            context.targetDistanceM
        );

        stopGuidance();

        state.plan = Object.freeze({
            id: row.id,

            userId: context.userId,

            marathonId: context.marathonId,

            targetDistanceM: context.targetDistanceM,

            createdAt: row.created_at,

            strategy
        });

        renderPlan();
        renderControls();
    }

    function estimatedSeconds(strategy) {
        return strategy.segments.reduce((total, segment) => {
            const meters =
                segment.end_distance_m -
                segment.start_distance_m;

            return total +
                meters / 1000 /
                segment.target_speed_kmh * 3600;

        }, 0);
    }


    // ========================================================
    // 6. RENDER STRATEGY
    // ========================================================

    function renderPlan() {
        if (!state.plan) {
            el.strategyContent.hidden = true;

            el.table.replaceChildren();

            setText(el.strategyBadge, "Nema strategije");

            el.strategyBadge.classList.remove("is-ready");

            return;
        }

        const strategy = state.plan.strategy;

        const seconds = estimatedSeconds(strategy);

        const averageSpeed =
            strategy.target_distance_m / 1000 /
            (seconds / 3600);

        el.strategyContent.hidden = false;

        setText(
            el.distance,
            distanceLabel(strategy.target_distance_m)
        );

        setText(el.estimate, formatClock(seconds));

        setText(el.pace, paceLabel(averageSpeed));

        setText(el.summary, strategy.summary);

        setText(
            el.createdAt,
            "Generisano: " +
            new Date(state.plan.createdAt)
                .toLocaleString("sr-Latn-RS")
        );

        el.table.replaceChildren();

        for (const segment of strategy.segments) {
            const tr = document.createElement("tr");

            tr.dataset.segmentIndex =
                String(segment.index);

            const values = [
                String(segment.index),

                `${number(segment.start_distance_m / 1000, 3)}–` +
                `${number(segment.end_distance_m / 1000, 3)} km`,

                speedLabel(segment.target_speed_kmh),

                paceLabel(segment.target_speed_kmh)
            ];

            for (const value of values) {
                const td = document.createElement("td");

                td.textContent = value;

                tr.append(td);
            }

            el.table.append(tr);
        }

        renderStrategyBadge();
    }

    function renderStrategyBadge() {
        setText(
            el.strategyBadge,
            state.active
                ? "Strategija aktivna"
                : state.plan
                    ? "Strategija spremna"
                    : "Nema strategije"
        );

        el.strategyBadge.classList.toggle(
            "is-ready",
            Boolean(state.plan)
        );
    }

    function highlightSegment(index) {
        for (const row of el.table.children) {
            row.classList.toggle(
                "is-active",
                Number(row.dataset.segmentIndex) === index
            );
        }
    }

    function renderControls() {
    const context = getContext();

    const busy = state.busy;

    const ready =
        isReady(context) && !busy;

    el.generate.disabled =
        !STRATEGY_BACKEND_ENABLED ||
        !ready ||
        !plansAllowed();

    el.load.disabled =
        !ready ||
        !plansAllowed();

    el.activate.disabled =
        !ready ||
        !state.plan ||
        !planMatchesContext() ||
        !paceGuidanceAllowed() ||
        state.active;

    el.clear.disabled =
        !state.plan || state.busy;

    el.stopCoach.disabled =
        !state.active;

    const voiceAllowed =
        paceGuidanceAllowed() &&
        state.preferences?.voice_instructions === true &&
        Boolean(getLocalVoice());

    el.voiceEnabled.disabled =
        !voiceAllowed;

    el.voiceTest.disabled =
        !voiceAllowed ||
        !el.voiceEnabled.checked;

    if (!voiceAllowed && el.voiceEnabled.checked) {
        el.voiceEnabled.checked = false;
        cancelVoice();
    }

    renderStrategyBadge();
}

    // ========================================================
    // 7. GENERATE NEW STRATEGY
    // ========================================================
    async function getStrategyErrorDetails(error) {
    const response = error?.context;
    const status = response?.status ?? null;

    let code = "";

    try {
        if (typeof response?.clone === "function") {
            const body = await response.clone().json();

            if (typeof body?.error === "string") {
                code = body.error;
            }
        }
    } catch {
        // Odgovor servera nije dostupan u JSON formatu.
    }

    const messages = new Map([
        [
            "INSUFFICIENT_TRAINING_HISTORY",
            "Nema dovoljno odgovarajućih treninga za izabranu distancu. " +
            "Potrebna su najmanje tri validna treninga iz poslednjih 90 dana, " +
            "od kojih najmanje dva odgovaraju kriterijumima distance. " +
            "Simulacije se ne računaju."
        ],
        [
            "STRATEGY_CONSENT_REQUIRED",
            "Za generisanje strategije potrebno je omogućiti AI personalizaciju, " +
            "evidentiranje treninga i personalizovane planove treninga."
        ],
        [
            "daily_limit",
            "Iskoristio si 15 AI zahteva u poslednja 24 sata."
        ],
        [
            "global_daily_limit",
            "Dostignut je dnevni limit AI zahteva za aplikaciju. " +
            "Pokušaj kasnije."
        ],
        [
            "duplicate_request",
            "Ovaj zahtev je već evidentiran. " +
            "Pokušaj da učitaš sačuvanu strategiju."
        ],
        [
            "request_in_progress",
            "Drugi AI zahtev je trenutno u obradi."
        ],
        [
            "INVALID_RACE",
            "Izabrana trka ili distanca nije dostupna."
        ],
        [
            "Invalid race parameters",
            "Podaci izabrane trke nisu ispravni."
        ],
        [
            "Invalid AI strategy",
            "AI nije uspeo da generiše validnu strategiju."
        ],
        [
            "Incomplete AI response",
            "AI nije završio generisanje strategije."
        ],
        [
            "Strategy persistence failed",
            "Strategiju trenutno nije moguće sačuvati."
        ],
        [
            "Request protection unavailable",
            "AI servis je privremeno nedostupan."
        ],
        [
            "Unauthorized",
            "Tvoja sesija nije validna. Prijavi se ponovo."
        ],
        [
            "Forbidden",
            "Nemaš potrebnu dozvolu za korišćenje AI trenera."
        ]
    ]);

    const statusMessages = new Map([
        [400, "Podaci zahteva nisu ispravni."],
        [401, "Prijavi se ponovo."],
        [403, "Nemaš potrebnu dozvolu."],
        [409, "Prethodni zahtev je već evidentiran ili je u obradi."],
        [422, "Podaci ne zadovoljavaju kriterijume za generisanje strategije."],
        [429, "AI servis je dostigao ograničenje zahteva. Pokušaj kasnije."],
        [500, "Došlo je do interne greške servera."],
        [502, "AI servis nije uspeo da obradi zahtev."],
        [503, "AI servis je privremeno nedostupan."]
    ]);

    const message =
        messages.get(code) ||
        statusMessages.get(status) ||
        "Strategija nije potvrđena. Proveri internet vezu " +
        "i pokušaj da učitaš sačuvanu strategiju.";

    const resetRequest = [
        "INSUFFICIENT_TRAINING_HISTORY",
        "STRATEGY_CONSENT_REQUIRED",
        "INVALID_RACE",
        "Invalid race parameters",
        "Invalid AI strategy",
        "Incomplete AI response",
        "daily_limit",
        "global_daily_limit"
    ].includes(code);

    return {
        message,
        resetRequest
    };
}

    async function generateStrategy() {
    if (
        !STRATEGY_BACKEND_ENABLED ||
        state.busy ||
        !isReady()
    ) return;

    state.busy = true;

    let request = null;
    let version = null;
    let responseConfirmed = false;

    renderControls();

    feedback("Priprema personalizovane strategije...");

    try {
        await refreshSettings();

        const context = observeContext();

        if (state.closed || !isReady(context)) {
            return;
        }

        if (!plansAllowed()) {
            feedback(
                "Omogući AI personalizaciju, evidentiranje treninga " +
                "i personalizovane planove treninga.",
                "error"
            );

            return;
        }

        version = state.contextVersion;

        const key = contextKey(context);

        if (
            !state.pendingRequest ||
            state.pendingRequest.key !== key
        ) {
            state.pendingRequest = {
                key,

                id: Runs.createRunId()
            };
        }

        request = state.pendingRequest;

        // Only the race identifier, target distance,
        // operation type and request UUID are transmitted.
        // No GPS coordinates or raw training history.

        const { data, error } =
            await db.functions.invoke(EDGE_FUNCTION, {

                body: {
                    mode: "race_strategy",

                    request_id:
                        request.id,

                    marathon_id:
                        context.marathonId,

                    target_distance_m:
                        context.targetDistanceM
                }
            });

        if (error) {
            throw error;
        }

        // Validate the server response.

        if (
            !data ||
            data.success !== true ||
            data.request_id !== request.id ||
            !data.race_strategy
        ) {
            throw new Error("Invalid strategy response");
        }

        responseConfirmed = true;

        if (state.pendingRequest === request) {
            state.pendingRequest = null;
        }

        if (
            state.closed ||
            version !== state.contextVersion ||
            !isReady()
        ) {
            if (!state.closed) {
                feedback(
                    "Strategija je sačuvana. Učitaj je kada se " +
                    "vratiš u režim pripreme."
                );
            }

            return;
        }

        await refreshSettings();

        if (
            state.closed ||
            version !== state.contextVersion ||
            !isReady() ||
            !plansAllowed()
        ) return;

        acceptStrategy(data.race_strategy);

        feedback(
            "Strategija je generisana i sačuvana.",
            "success"
        );

    } catch (error) {

        // If the server already confirmed the strategy,
        // do not repeat the AI request.

        if (responseConfirmed) {
            if (
                !state.closed &&
                version === state.contextVersion
            ) {
                feedback(
                    "Strategija je sačuvana, ali nije moguće " +
                    "prikazati je. Učitaj sačuvanu strategiju.",
                    "error"
                );
            }

            return;
        }

        // Read and translate the server error.

        const details =
            await getStrategyErrorDetails(error);

        // Reset only a request with a known rejection.

        if (
            details.resetRequest &&
            request &&
            state.pendingRequest === request
        ) {
            state.pendingRequest = null;
        }

        // Do not display errors from an outdated context.

        if (
            state.closed ||
            (
                version !== null &&
                version !== state.contextVersion
            )
        ) return;

        feedback(
            details.message,
            "error"
        );

    } finally {
        state.busy = false;

        renderControls();
    }
}


// ========================================================
// 8. LOAD SAVED STRATEGY
// ========================================================

async function loadStrategy() {
    if (state.busy || !isReady())
        return;

    state.busy = true;

    renderControls();

    feedback("Učitavanje sačuvane strategije...");

    try {
        await refreshSettings();

        const context = observeContext();

        if (!isReady(context) || !plansAllowed())
            throw new Error("STRATEGY_CONSENT_REQUIRED");

        const version = state.contextVersion;

        let query = db
            .from("race_strategies")
            .select(
                "id,marathon_id,target_distance_m," +
                "strategy,created_at"
            )
            .eq("user_id", context.userId)
            .eq(
                "target_distance_m",
                context.targetDistanceM
            );

        query = context.marathonId

            ? query.eq(
                "marathon_id",
                context.marathonId
            )

            : query.is("marathon_id", null);

        const { data, error } = await query

            .order("created_at", {
                ascending: false
            })

            .order("id", {
                ascending: false
            })

            .limit(1)

            .maybeSingle();

        if (
            state.closed ||
            version !== state.contextVersion ||
            !isReady() ||
            !plansAllowed()
        ) return;

        if (error)
            throw error;

        state.pendingRequest = null;

        if (!data) {
            feedback(
                "Nema sačuvane strategije za izabranu trku."
            );

            return;
        }

        acceptStrategy(data);

        feedback(
            "Sačuvana strategija je učitana.",
            "success"
        );

    } catch {
        feedback(
            "Nije moguće učitati strategiju. Proveri dozvole i internet vezu.",
            "error"
        );

    } finally {
        state.busy = false;

        renderControls();
    }
}

    // ========================================================
    // 9. ACTIVATE / DEACTIVATE
    // ========================================================

    async function activateStrategy() {
        if (
            state.busy ||
            !isReady() ||
            !state.plan
        ) return;

        state.busy = true;

        renderControls();

        try {
            const version = state.contextVersion;

            await refreshSettings();

            if (
                version !== state.contextVersion ||
                !isReady() ||
                !paceGuidanceAllowed() ||
                !planMatchesContext()
            ) {
                throw new Error("GUIDANCE_NOT_ALLOWED");
            }

            state.active = true;

            state.lastAdviceKey = null;
            state.lastVoiceKey = null;
            state.segmentIndex = -1;

            el.liveContent.hidden = false;

            feedback(
                "Strategija je aktivirana. Instrukcije počinju kada pokreneš praćenje.",
                "success"
            );

            updateCoach(Marathon.getMetrics());

        } catch {
            feedback(
                "Aktiviranje nije moguće. Proveri podešavanja AI trenera na profilu.",
                "error"
            );

        } finally {
            state.busy = false;

            renderControls();
        }
    }

    function stopGuidance() {
        state.active = false;
        state.segmentIndex = -1;
        state.lastAdviceKey = null;
        state.lastVoiceKey = null;

        cancelVoice();

        highlightSegment(-1);

        el.liveContent.hidden = true;

        Marathon.clearCoachMessage();

        renderStrategyBadge();
    }

    function clearPlan() {
        stopGuidance();

        state.plan = null;

        renderPlan();
    }


    // ========================================================
    // 10. LOCAL VOICE GUIDANCE
    //
    // Only local speech synthesis voices are used.
    // No external text-to-speech API.
    // ========================================================

    function speechSupported() {
        return (
            "speechSynthesis" in window &&
            "SpeechSynthesisUtterance" in window
        );
    }

    function getLocalVoice() {
        if (!speechSupported())
            return null;

        return window.speechSynthesis

            .getVoices()

            .find(voice =>

                voice.localService === true &&

                /^sr(?:[-_]|$)/i.test(voice.lang)

            ) ?? null;
    }

    function cancelVoice() {
        if (speechSupported())
            window.speechSynthesis.cancel();
    }

    function renderVoiceStatus() {
        if (!speechSupported()) {
            setText(
                el.voiceStatus,
                "Pregledač ne podržava glasovne instrukcije."
            );

            return;
        }

        if (!getLocalVoice()) {
            setText(
                el.voiceStatus,
                "Lokalni srpski glas nije dostupan. Tekstualne instrukcije ostaju dostupne."
            );

            return;
        }

        if (
            !paceGuidanceAllowed() ||
            state.preferences?.voice_instructions !== true
        ) {
            setText(
                el.voiceStatus,
                "Glasovne instrukcije nisu dozvoljene trenutnim podešavanjima."
            );

            return;
        }

        setText(
            el.voiceStatus,
            el.voiceEnabled.checked
                ? "Lokalne glasovne instrukcije su uključene."
                : "Glasovne instrukcije su isključene."
        );
    }

    function speak(message, key, test = false) {
        if (
            state.closed ||
            !speechSupported() ||
            !el.voiceEnabled.checked ||
            !paceGuidanceAllowed() ||
            state.preferences?.voice_instructions !== true
        ) return;

        const voice = getLocalVoice();

        if (!voice)
            return;

        const now = Date.now();

        let interval = MIN_VOICE_INTERVAL_MS;

        switch (state.preferences?.feedback_frequency) {
            case "low":
                interval = 120000;
                break;

            case "medium":
                interval = 60000;
                break;

            case "high":
                interval = 45000;
                break;
        }

        if (!test) {
            if (
                !state.active ||
                getContext().phase !== "running" ||
                state.lastVoiceKey === key ||
                now - state.lastVoiceAt < interval
            ) return;
        }

        const utterance =
            new SpeechSynthesisUtterance(message);

        utterance.voice = voice;
        utterance.lang = voice.lang;
        utterance.rate = 1;
        utterance.pitch = 1;
        utterance.volume = 1;

        cancelVoice();

        try {
            window.speechSynthesis.speak(utterance);

            state.lastVoiceAt = now;
            state.lastVoiceKey = key;

        } catch {
            setText(
                el.voiceStatus,
                "Glasovnu instrukciju trenutno nije moguće reprodukovati."
            );
        }
    }


    // ========================================================
    // 11. FIND ACTIVE SEGMENT
    // ========================================================

    function findSegment(progressM) {
        if (
            !state.plan ||
            !Number.isFinite(progressM) ||
            progressM < 0
        ) return null;

        return state.plan.strategy.segments.find(segment =>

            progressM >= segment.start_distance_m &&
            progressM < segment.end_distance_m

        ) ?? null;
    }


    // ========================================================
    // 12. SPEED COMPARISON
    // ========================================================

    function compareSpeed(current, target) {
        if (
            !Number.isFinite(current) ||
            current < 0 ||
            !Number.isFinite(target) ||
            target <= 0
        ) {
            return {
                status: "unknown",
                difference: null,
                ratio: null
            };
        }

        const difference = current - target;

        const tolerance =
            Math.max(0.4, target * 0.05);

        return {
            status:

                difference > tolerance

                    ? "too-fast"

                    : difference < -tolerance

                        ? "too-slow"

                        : "on-target",

            difference,

            ratio: current / target
        };
    }

    function renderComparison(comparison) {
        el.speedMeter.dataset.state =
            comparison.status;

        el.speedFill.style.width =

            comparison.ratio === null

                ? "0%"

                : `${Math.max(
                    0,
                    Math.min(100, comparison.ratio * 50)
                )}%`;

        setText(
            el.speedDifference,

            comparison.difference === null

                ? "—"

                : `${
                    comparison.difference > 0 ? "+" : ""
                }${number(comparison.difference, 1)} km/h`
        );
    }


    // ========================================================
    // 13. COACH MESSAGES
    // ========================================================

    function showMessage(message, status = "Aktivno") {
        setText(el.coachMessage, message);
        setText(el.coachBadge, status);

        el.coachBadge.classList.toggle(
            "is-ready",
            status === "Aktivno"
        );
    }

    function showWaiting(message, status = "Na čekanju") {
        state.lastAdviceKey = null;

        cancelVoice();

        setText(el.currentSpeed, "—");

        setText(el.nextInstruction, message);

        renderComparison({
            status: "unknown",
            difference: null,
            ratio: null
        });

        showMessage(message, status);
    }

    function buildAdvice(comparison, currentSpeed) {
        if (currentSpeed < 2) {
            return {
                key: "stationary",

                text:
                    "Trenutno se krećeš veoma sporo ili miruješ. Nastavi kada budeš spreman."
            };
        }

        switch (comparison.status) {

            case "too-fast":
                return {
                    key: "too-fast",

                    text:
                        "Trenutna brzina je iznad predloženog tempa. Razmisli o postepenom usporavanju."
                };

            case "too-slow":
                return {
                    key: "too-slow",

                    text:
                        "Trenutna brzina je ispod plana. Nemoj forsirati ubrzanje. Prilagodi tempo svom osećaju."
                };

            case "on-target":
                return {
                    key: "on-target",

                    text:
                        "Trenutno si blizu predloženog tempa. Nastavi ravnomerno ako ti prija."
                };

            default:
                return {
                    key: "unknown",

                    text:
                        "Trenutna brzina nije dovoljno pouzdana za poređenje sa strategijom."
                };
        }
    }


    // ========================================================
    // 14. LIVE COACH
    //
    // This function does not call any AI service.
    // ========================================================

    function updateCoach(metrics) {
        if (state.closed)
            return;

        const context = observeContext();

        if (
            state.plan &&
            (
                !planMatchesContext() ||
                !plansAllowed()
            )
        ) {
            clearPlan();

            renderControls();

            return;
        }

        if (!state.active || !state.plan)
            return;

        if (!paceGuidanceAllowed()) {
            stopGuidance();

            renderControls();

            return;
        }

        el.liveContent.hidden = false;

        const strategy = state.plan.strategy;

        if (context.phase === "ready") {
            const segment = strategy.segments[0];

            renderActiveSegment(
                segment,
                0,
                null
            );

            showWaiting(
                "Strategija je spremna. Pokreni praćenje."
            );

            return;
        }

        if (context.phase === "paused") {
            showWaiting(
                "Trening je pauziran.",
                "Pauzirano"
            );

            return;
        }

        if (context.phase === "finished") {
            stopGuidance();

            showMessage(
                "Sesija je završena. Rezultat možeš sačuvati u istoriji treninga.",
                "Završeno"
            );

            renderControls();

            return;
        }

        if (
            !metrics ||
            metrics.marathonId !== context.marathonId ||
            metrics.targetDistanceM !== context.targetDistanceM
        ) {
            showWaiting(
                "Čekanje podataka o trenutnoj trci."
            );

            return;
        }

        const progressM = metrics.progressM;

        if (!Number.isFinite(progressM)) {
            showWaiting("Napredak nije dostupan.");

            return;
        }

        if (progressM >= strategy.target_distance_m) {
            showWaiting(
                "Prema proceni aplikacije dostignuta je ciljna distanca.",
                "Cilj dostignut"
            );

            return;
        }

        const segment = findSegment(progressM);

        if (!segment) {
            showWaiting(
                "Nije moguće odrediti trenutni segment."
            );

            return;
        }

        const validSpeed =
            metrics.trackingActive === true &&
            metrics.speedFresh === true &&
            (
                metrics.simulated === true ||
                metrics.gpsSignal === "ok"
            ) &&
            Number.isFinite(metrics.currentSpeedKmh) &&
            metrics.currentSpeedKmh >= 0;

        const validRoute =
            metrics.onRoute !== false;

        const currentSpeed =
            validSpeed && validRoute
                ? metrics.currentSpeedKmh
                : null;

        renderActiveSegment(
            segment,
            progressM,
            currentSpeed
        );

        if (!validSpeed || !validRoute) {
            showWaiting(
                validRoute

                    ? "GPS signal nije dovoljno pouzdan. Instrukcije o tempu su privremeno obustavljene."

                    : "Položaj na trasi nije potvrđen. Prati zvanične oznake trke.",

                "Čekanje GPS-a"
            );

            return;
        }

        const comparison = compareSpeed(
            currentSpeed,
            segment.target_speed_kmh
        );

        renderComparison(comparison);

        const advice = buildAdvice(
            comparison,
            currentSpeed
        );

        let message = advice.text;

        let adviceKey =
            `${segment.index}:${advice.key}`;

        // Optional water station reminder.
        // No mandatory drinking schedule or medical advice.

        const waterDistanceM =
            Number.isFinite(
                metrics.nextWaterStationDistanceKm
            )

                ? metrics.nextWaterStationDistanceKm * 1000

                : null;

        if (
            state.preferences?.hydration_reminders === true &&
            metrics.progressSource === "route" &&
            waterDistanceM !== null &&
            waterDistanceM > 0 &&
            waterDistanceM <= 200
        ) {
            message +=
                " Približavaš se evidentiranoj stanici za vodu.";

            adviceKey += ":water";
        }

        showMessage(message);

        if (adviceKey !== state.lastAdviceKey) {
            state.lastAdviceKey = adviceKey;
        }

        // The speech function performs its own deduplication
        // and time interval checks.

        speak(message, adviceKey);
    }


    // ========================================================
    // 15. RENDER CURRENT SEGMENT
    // ========================================================

    function renderActiveSegment(
        segment,
        progressM,
        currentSpeed
    ) {
        const target =
            segment.target_speed_kmh;

        const remaining = Math.max(
            0,
            segment.end_distance_m - progressM
        );

        setText(
            el.segmentName,
            `Segment ${segment.index}`
        );

        setText(
            el.segmentRange,

            `${number(segment.start_distance_m / 1000, 3)}–` +
            `${number(segment.end_distance_m / 1000, 3)} km`
        );

        setText(
            el.currentSpeed,
            speedLabel(currentSpeed)
        );

        setText(
            el.targetSpeed,
            speedLabel(target)
        );

        setText(
            el.targetPace,
            paceLabel(target)
        );

        setText(
            el.nextSegment,
            distanceLabel(remaining)
        );

        const next =
            state.plan.strategy.segments[segment.index];

        setText(
            el.nextInstruction,

            next

                ? `Sledeći segment: predložena brzina ${speedLabel(next.target_speed_kmh)}.`

                : "Ovo je poslednji segment strategije."
        );

        if (state.segmentIndex !== segment.index) {
            state.segmentIndex = segment.index;

            highlightSegment(segment.index);
        }
    }


    // ========================================================
    // 16. BUTTON EVENTS
    // ========================================================

    el.generate.addEventListener(
        "click",
        generateStrategy
    );

    el.load.addEventListener(
        "click",
        loadStrategy
    );

    el.activate.addEventListener(
        "click",
        activateStrategy
    );

    el.clear.addEventListener("click", () => {
        clearPlan();

        feedback(
            "Strategija je isključena. Sačuvana verzija ostaje u istoriji strategija."
        );

        renderControls();
    });

    el.stopCoach.addEventListener("click", () => {
        stopGuidance();

        feedback("Instrukcije su zaustavljene.");

        renderControls();
    });

    el.voiceEnabled.addEventListener("change", () => {
        if (!el.voiceEnabled.checked)
            cancelVoice();

        state.lastVoiceKey = null;

        renderVoiceStatus();
        renderControls();
    });

    el.voiceTest.addEventListener("click", () => {
        speak(
            "B Main Quest. Glasovne instrukcije su spremne.",
            "voice-test",
            true
        );
    });

    if (speechSupported()) {
        window.speechSynthesis.addEventListener(
            "voiceschanged",
            () => {
                renderControls();
                renderVoiceStatus();
            }
        );
    }


    // ========================================================
    // 17. MARATHON METRICS EVENT
    // ========================================================

    document.addEventListener(
        "bmainquest:marathon-metrics",

        event => {

            if (state.closed)
                return;

            state.metrics = event.detail;

            observeContext();

            // No database or AI call in this event.
            // Settings are refreshed separately.

            updateCoach(state.metrics);

            renderControls();
        }
    );


    // ========================================================
    // 18. PERIODIC SETTINGS REFRESH
    // ========================================================

    const settingsTimer = setInterval(() => {
        if (
            state.closed ||
            !getContext().userId
        ) return;

        void refreshSettings();

    }, SETTINGS_REFRESH_MS);

    document.addEventListener(
        "visibilitychange",
        () => {
            if (document.visibilityState === "visible") {

                void refreshSettings();

            } else {

                cancelVoice();
            }
        }
    );

    window.addEventListener("pagehide", () => {
        cancelVoice();
    });


    // ========================================================
    // 19. AUTHENTICATION AND CLEANUP
    // ========================================================

    function cleanup() {
        state.closed = true;

        clearInterval(settingsTimer);

        state.pendingRequest = null;

        state.privacy = null;
        state.preferences = null;

        clearPlan();

        cancelVoice();

        renderControls();
    }

    if (typeof db !== "undefined" && db) {
        db.auth.onAuthStateChange((event, session) => {
            const userId = getContext().userId;

            if (
                event === "SIGNED_OUT" ||
                (
                    userId &&
                    session?.user?.id &&
                    session.user.id !== userId
                )
            ) {
                cleanup();
            }
        });
    }


    // ========================================================
    // 20. INITIALIZATION
    // ========================================================

    async function initialize() {
        if (
            state.closed ||
            typeof db === "undefined" ||
            !db
        ) return;

        el.voiceEnabled.checked = false;

        observeContext();

        renderPlan();
        renderControls();

        // Marathon page authentication is asynchronous.
        // Wait for its public context without blocking the page.

        for (let attempt = 0; attempt < 100; attempt++) {
            if (state.closed)
                return;

            if (getContext().userId)
                break;

            await new Promise(
                resolve => setTimeout(resolve, 200)
            );
        }

        if (!getContext().userId)
            return;

        observeContext();

        await refreshSettings();

        renderControls();
        renderVoiceStatus();

        if (!STRATEGY_BACKEND_ENABLED) {
            feedback(
                "Generisanje novih strategija biće dostupno nakon povezivanja AI backenda."
            );
        }
    }

    initialize();

})();