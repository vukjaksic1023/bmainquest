/* ============================================================
   BMAINQUEST - TRAINING PAGE
   Team: Peace N Love
   File: js/training.js
============================================================ */

(function () {
    "use strict";

    const $ = id => document.getElementById(id);

    const GPS = window.BMQGps;
    const Maps = window.BMQMap;
    const Runs = window.BMQRunData;

    const PAGE_SIZE = 30;
    const PRIVACY_CHECK_MS = 15000;

    const TRAINING_TYPES = {
        easy_run: "Lagano trčanje",
        long_run: "Dužina",
        tempo_run: "Tempo trčanje",
        interval: "Intervalni trening",
        recovery_run: "Trčanje oporavka",
        marathon: "Maraton",
        free_run: "Slobodno trčanje"
    };

    const SOURCE_LABELS = {
        gps: "GPS",
        manual: "Ručni unos",
        demo: "Simulacija"
    };

    const PHASE_LABELS = {
        ready: "Spremno",
        acquiring: "Traženje GPS signala",
        running: "Trening u toku",
        paused: "Pauzirano",
        finished: "Završeno",
        saved: "Sačuvano"
    };

    const SIGNAL_LABELS = {
        idle: "Čeka pokretanje",
        acquiring: "Traženje lokacije",
        ok: "Dobar GPS signal",
        weak: "Slab GPS signal",
        unavailable: "GPS nije dostupan",
        lost: "GPS signal izgubljen"
    };


    // ========================================================
    // 1. APPLICATION STATE
    // ========================================================

    const state = {
        user: null,
        privacy: null,

        phase: "ready",
        signal: "idle",

        runId: null,
        startedAt: null,
        trainingType: "easy_run",

        distanceM: 0,
        accumulatedMs: 0,
        runningSince: null,

        speedMps: null,

        points: [],
        pointCount: 0,
        lastPointTime: null,
        pointIntervalMs: 3000,

        splits: [],
        splitWarning: false,

        lastFix: null,
        lastAcceptedAt: null,

        saving: false,
        starting: false,
        loggingOut: false,

        sessions: [],
        historyLoading: false,
        historyHasMore: false,
        historyTotal: 0,

        selectedSession: null,
        selectionVersion: 0
    };

    let distanceMeter = null;
    let splitMeter = null;
    let tracker = null;

    let liveMap = null;
    let historyMap = null;

    let clockTimer = null;
    let privacyTimer = null;
    let privacyRequest = null;

    let wakeLock = null;
    let wakeRequest = false;

    let manualRetry = null;

    let leaving = false;


    // ========================================================
    // 2. GENERAL HELPERS
    // ========================================================

    function text(id, value) {
        $(id).textContent = String(value);
    }

    function showStatus(id, message, type = "") {
        const el = $(id);

        el.textContent = message;

        el.className = type
            ? `status ${type}`
            : "status";

        el.hidden = !message;
    }

    function gpsFeedback(message, type = "") {
        showStatus("gps-feedback", message, type);
    }

    function formFeedback(message, type = "") {
        showStatus("form-feedback", message, type);
    }

    function clock(ms) {
        const total = Math.max(
            0,
            Math.floor((ms || 0) / 1000)
        );

        const hours = Math.floor(total / 3600);
        const minutes = Math.floor(total % 3600 / 60);
        const seconds = total % 60;

        const pad = n => String(n).padStart(2, "0");

        return hours > 0
            ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
            : `${pad(minutes)}:${pad(seconds)}`;
    }

    function distanceLabel(meters) {
        return `${(Math.max(0, meters || 0) / 1000).toFixed(2)} km`;
    }

    function speedLabel(kmh) {
        return Number.isFinite(kmh) && kmh >= 0
            ? `${kmh.toFixed(2)} km/h`
            : "— km/h";
    }

    function paceLabel(seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0)
            return "--:-- /km";

        return `${clock(Math.round(seconds) * 1000)} /km`;
    }

    function dateLabel(value) {
        const date = new Date(value);

        if (!Number.isFinite(date.getTime()))
            return "Nepoznat datum";

        return date.toLocaleString("sr-Latn-RS", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
        });
    }

    function localDateTime(date = new Date()) {
        const pad = n => String(n).padStart(2, "0");

        return (
            `${date.getFullYear()}-` +
            `${pad(date.getMonth() + 1)}-` +
            `${pad(date.getDate())}T` +
            `${pad(date.getHours())}:` +
            `${pad(date.getMinutes())}`
        );
    }

    function parseDuration(value) {
        const parts = String(value ?? "")
            .trim()
            .split(":");

        if (
            ![2, 3].includes(parts.length) ||
            parts.some(p => !/^\d{1,5}$/.test(p))
        ) return NaN;

        const nums = parts.map(Number);

        if (nums[nums.length - 1] >= 60)
            return NaN;

        if (nums.length === 3 && nums[1] >= 60)
            return NaN;

        return nums.reduce((a, b) => a * 60 + b, 0);
    }

    function errorMessage(error) {
        const code = String(error?.message ?? "");

        const errors = {
            AUTH_REQUIRED:
                "Sesija više nije aktivna. Prijavi se ponovo.",

            TRAINING_CONSENT_REQUIRED:
                "Čuvanje podataka o treningu nije dozvoljeno na profilu.",

            GPS_CONSENT_REQUIRED:
                "Podešavanja GPS privatnosti su promenjena. Pokušaj ponovo.",

            INVALID_DISTANCE:
                "Distanca mora biti između 1 m i 300 km.",

            INVALID_DURATION:
                "Trajanje treninga nije ispravno.",

            INVALID_START_TIME:
                "Datum i vreme početka nisu ispravni.",

            SECURE_CONTEXT_REQUIRED:
                "Otvori aplikaciju preko HTTPS-a ili localhost adrese.",

            INVALID_GPS_POINT:
                "GPS istorija sadrži neispravne podatke.",

            SPLIT_DURATION_MISMATCH:
                "Vremena segmenata ne odgovaraju ukupnom trajanju."
        };

        return errors[code] ??
            "Operacija nije uspela. Proveri vezu i pokušaj ponovo.";
    }

    function createElement(tag, className, value) {
        const el = document.createElement(tag);

        if (className)
            el.className = className;

        if (value !== undefined)
            el.textContent = String(value);

        return el;
    }


    // ========================================================
    // 3. ACTIVE TRAINING CLOCK
    // ========================================================

    function elapsedMs() {
        if (state.runningSince === null)
            return state.accumulatedMs;

        return state.accumulatedMs +
            Math.max(0, performance.now() - state.runningSince);
    }

    function startClock() {
        if (state.runningSince === null)
            state.runningSince = performance.now();

        if (clockTimer !== null)
            return;

        clockTimer = setInterval(() => {

            if (
                state.lastAcceptedAt !== null &&
                Date.now() - state.lastAcceptedAt > 20000
            ) {
                state.speedMps = null;
                invalidateSplits();
            }

            if (elapsedMs() >= Runs.MAX_DURATION_SEC * 1000) {
                finishTraining();
                return;
            }

            renderLiveStats();

        }, 1000);
    }

    function stopClock() {
        state.accumulatedMs = Math.min(
            elapsedMs(),
            Runs.MAX_DURATION_SEC * 1000
        );

        state.runningSince = null;

        if (clockTimer !== null)
            clearInterval(clockTimer);

        clockTimer = null;
    }


    // ========================================================
    // 4. SCREEN WAKE LOCK
    // ========================================================

    function activeTracking() {
        return state.phase === "running" ||
            state.phase === "acquiring";
    }

    async function requestWakeLock() {
        if (
            wakeLock ||
            wakeRequest ||
            !activeTracking() ||
            document.visibilityState !== "visible"
        ) return;

        if (!navigator.wakeLock) {
            text(
                "wake-line",
                "Drži stranicu otvorenom tokom treninga."
            );

            return;
        }

        wakeRequest = true;

        try {
            const lock = await navigator.wakeLock.request("screen");

            if (!activeTracking() || leaving) {
                await lock.release();
                return;
            }

            wakeLock = lock;

            text(
                "wake-line",
                "Aktivno održavanje ekrana uključenim."
            );

            lock.addEventListener("release", () => {
                if (wakeLock === lock) {
                    wakeLock = null;

                    text(
                        "wake-line",
                        "Održavanje ekrana je prekinuto."
                    );
                }
            });

        } catch {
            text(
                "wake-line",
                "Automatsko održavanje ekrana nije dostupno."
            );
        } finally {
            wakeRequest = false;
        }
    }

    function releaseWakeLock() {
        const lock = wakeLock;

        wakeLock = null;

        if (lock)
            lock.release().catch(() => {});

        text(
            "wake-line",
            "Pregledač može prekinuti GPS praćenje kada je ekran zaključan."
        );
    }


    // ========================================================
    // 5. PRIVACY
    // ========================================================

    function canTrack() {
        return state.privacy?.location_tracking === true;
    }

    function canSave() {
        return state.privacy?.training_data_collection === true;
    }

    function canStoreGps() {
        return canTrack() &&
            canSave() &&
            state.privacy?.gps_history_collection === true;
    }

    function canPersonalize() {
        return canSave() &&
            state.privacy?.ai_personalization === true;
    }

    function clearPreciseHistory() {
        state.points = [];
        state.lastPointTime = null;
    }

    function clearLocationDisplay() {
        state.lastFix = null;

        text("live-lat", "—");
        text("live-lng", "—");
        text("live-accuracy", "—");

        liveMap?.clearRunner();
        liveMap?.clearTrack();
        liveMap?.setTilesEnabled(false);

        $("map-tiles-enabled").checked = false;
    }

    async function refreshPrivacy() {
        if (!state.user || leaving)
            return null;

        if (privacyRequest)
            return privacyRequest;

        privacyRequest = (async () => {

            try {
                state.privacy = await Runs.readPrivacy(
                    db,
                    state.user.id
                );

            } catch {
                state.privacy = null;
            }

            if (!canStoreGps()) {
                clearPreciseHistory();
                clearHistoryMap();

                state.selectionVersion++;
            }

            if (!canTrack()) {
                if (activeTracking()) {
                    pauseTraining();

                    gpsFeedback(
                        "Praćenje je pauzirano jer dozvola za lokaciju nije potvrđena.",
                        "error"
                    );
                }

                clearLocationDisplay();
            }

            renderPrivacy();
            renderControls();

            return state.privacy;

        })().finally(() => {
            privacyRequest = null;
        });

        return privacyRequest;
    }

    function renderPrivacy() {
        const badge = $("gps-permission-badge");

        if (!canTrack()) {

            badge.textContent = "Lokacija isključena";
            badge.classList.remove("is-ready");

            text(
                "gps-helper-text",
                "Uključi praćenje lokacije na profilu za GPS trening."
            );

        } else if (!GPS.isSupported()) {

            badge.textContent = "GPS nije dostupan";
            badge.classList.remove("is-ready");

            text(
                "gps-helper-text",
                "GPS zahteva podržan pregledač i HTTPS ili localhost."
            );

        } else {

            badge.textContent = "GPS spreman";
            badge.classList.add("is-ready");

            text(
                "gps-helper-text",
                canStoreGps()
                    ? "GPS istorija može biti sačuvana uz trening."
                    : "GPS radi uživo, ali precizne koordinate neće biti sačuvane bez svih potrebnih dozvola."
            );
        }

        $("privacy-notice").hidden = canSave() && canTrack();

        if (!canSave()) {

            text(
                "privacy-notice-title",
                "Čuvanje treninga je isključeno"
            );

            text(
                "privacy-notice-desc",
                "Možeš pratiti trening uživo ako je lokacija dozvoljena, ali rezultat ne možeš sačuvati bez dozvole za prikupljanje podataka."
            );

        } else if (!canTrack()) {

            text(
                "privacy-notice-title",
                "Praćenje lokacije je isključeno"
            );

            text(
                "privacy-notice-desc",
                "Ručni unos treninga ostaje dostupan."
            );
        }

        text(
            "training-ai-status",
            canPersonalize()
                ? "Personalizacija dozvoljena"
                : "Personalizacija isključena"
        );
    }


    // ========================================================
    // 6. MAP INITIALIZATION
    // ========================================================

    function initMap() {
        try {
            liveMap = Maps?.createMap(
                $("belgrade-map"),
                {
                    tilesEnabled: false,

                    onTileProblem() {
                        text(
                            "map-note",
                            "Podloga se ne učitava. GPS putanja i dalje može biti prikazana."
                        );

                        $("map-note").hidden = false;
                    }
                }
            ) ?? null;

        } catch {
            liveMap = null;
        }

        $("map-tiles-enabled").checked = false;
        $("map-tiles-enabled").disabled = !liveMap;

        if (!liveMap) {
            text(
                "map-note",
                "Mapa trenutno nije dostupna. GPS merenje i ručni unos mogu i dalje raditi."
            );

            $("map-note").hidden = false;
        }

        setTimeout(() => liveMap?.invalidate(), 50);
    }

    function clearHistoryMap() {
        historyMap?.destroy();
        historyMap = null;

        $("history-map-wrapper").hidden = true;
        $("history-map-tiles-enabled").checked = false;
    }

    $("map-tiles-enabled").addEventListener("change", () => {
        liveMap?.setTilesEnabled(
            $("map-tiles-enabled").checked
        );
    });

    $("btn-recenter").addEventListener("click", () => {
        liveMap?.recenter();
    });

    $("btn-fit-track").addEventListener("click", () => {
        liveMap?.fitTrack();
    });


    // ========================================================
    // 7. KILOMETER SPLIT STATISTICS
    // ========================================================

    function invalidateSplits() {
        splitMeter?.invalidate();

        state.splitWarning = true;
        state.splits = [];
    }

    function renderSplitTable(bodyId, rows) {
        const body = $(bodyId);

        body.replaceChildren();

        for (const row of rows) {
            const meters =
                row.end_distance_m - row.start_distance_m;

            const values = [
                `${row.split_index}.`,
                `${meters} m`,
                clock(row.duration_ms),

                speedLabel(
                    Runs.averageSpeedKmh(
                        meters,
                        row.duration_ms
                    )
                ),

                paceLabel(
                    Runs.averagePaceSec(
                        meters,
                        row.duration_ms
                    )
                )
            ];

            const tr = document.createElement("tr");

            for (const value of values) {
                tr.append(
                    createElement("td", "", value)
                );
            }

            body.append(tr);
        }
    }

    function completedSplits() {
        return state.splits.filter(row =>
            row.end_distance_m -
                row.start_distance_m === 1000
        );
    }

    function renderSplits() {
        const finished =
            state.phase === "finished" ||
            state.phase === "saved";

        const rows = finished
            ? state.splits
            : completedSplits();

        const completed = completedSplits();

        const currentIndex = completed.length + 1;

        const currentMeters = Math.max(
            0,
            Math.min(
                1000,
                state.distanceM - completed.length * 1000
            )
        );

        const previousMs = completed.reduce(
            (total, row) => total + row.duration_ms,
            0
        );

        const currentMs = Math.max(
            0,
            elapsedMs() - previousMs
        );

        text("live-split-count", completed.length);

        text(
            "current-split-label",
            state.splitWarning
                ? "Statistika nedostupna"
                : `Kilometar ${currentIndex}`
        );

        text(
            "current-split-distance",
            state.splitWarning
                ? "—"
                : `${Math.floor(currentMeters)} / 1000 m`
        );

        $("current-split-progress").value =
            state.splitWarning ? 0 : currentMeters;

        text(
            "current-split-time",
            state.splitWarning ? "—" : clock(currentMs)
        );

        text(
            "current-split-speed",
            state.splitWarning
                ? "—"
                : speedLabel(
                    Runs.averageSpeedKmh(
                        currentMeters,
                        currentMs
                    )
                )
        );

        text(
            "split-status",
            state.splitWarning
                ? "Nepouzdani podaci"
                : finished
                    ? "Završeno"
                    : state.phase === "ready"
                        ? "Čeka trening"
                        : "Praćenje segmenata"
        );

        $("live-splits-warning").hidden =
            !state.splitWarning;

        text(
            "live-splits-warning",
            state.splitWarning
                ? "GPS signal nije bio dovoljno pouzdan. Segmenti se neće sačuvati, ali osnovni rezultat može biti sačuvan."
                : ""
        );

        $("live-splits-empty").hidden =
            rows.length > 0 || state.splitWarning;

        $("live-splits-wrapper").hidden =
            rows.length === 0;

        if (rows.length === 0 && finished) {
            text(
                "live-splits-empty",
                "Nema pouzdane segmentne statistike za ovaj trening."
            );
        } else {
            text(
                "live-splits-empty",
                "Statistika će se pojaviti nakon prvog pređenog kilometra."
            );
        }

        renderSplitTable("live-splits-body", rows);
    }


    // ========================================================
    // 8. LIVE DASHBOARD
    // ========================================================

    function renderLiveStats() {
        const duration = elapsedMs();

        const currentSpeed =
            state.phase === "running" &&
            state.signal === "ok" &&
            Number.isFinite(state.speedMps)
                ? state.speedMps * 3.6
                : null;

        text("live-distance", distanceLabel(state.distanceM));
        text("live-elapsed", clock(duration));
        text("live-points-count", state.pointCount);

        text(
            "live-speed",
            speedLabel(currentSpeed)
        );

        text(
            "live-average-speed",
            speedLabel(
                Runs.averageSpeedKmh(
                    state.distanceM,
                    duration
                )
            )
        );

        text(
            "live-pace",
            paceLabel(
                currentSpeed > 0
                    ? 3600 / currentSpeed
                    : null
            )
        );

        text(
            "live-average-pace",
            paceLabel(
                Runs.averagePaceSec(
                    state.distanceM,
                    duration
                )
            )
        );

        text(
            "live-gps-state",
            activeTracking()
                ? SIGNAL_LABELS[state.signal] ?? "GPS"
                : PHASE_LABELS[state.phase]
        );

        renderSplits();
    }

    function renderControls() {
        const phase = state.phase;

        const busy =
            state.saving ||
            state.starting ||
            state.loggingOut;

        const badge = $("training-phase");

        badge.dataset.phase = phase;
        badge.textContent = PHASE_LABELS[phase];

        $("btn-start-gps").disabled =
            busy ||
            !canTrack() ||
            !GPS.isSupported() ||
            !["ready", "paused"].includes(phase);

        text(
            "btn-start-gps",
            phase === "paused"
                ? "Nastavi trening"
                : "Pokreni praćenje"
        );

        $("btn-pause-gps").disabled =
            busy || !activeTracking();

        $("btn-stop-gps").disabled =
            busy ||
            !["running", "acquiring", "paused"].includes(phase);

        $("btn-save-gps-run").disabled =
            busy ||
            phase !== "finished" ||
            state.distanceM < 1 ||
            !canSave();

        text(
            "btn-save-gps-run",
            state.saving && phase === "finished"
                ? "Čuvanje..."
                : phase === "saved"
                    ? "Trening sačuvan"
                    : "Sačuvaj GPS trening"
        );

        $("btn-reset-gps").disabled =
            busy ||
            !["finished", "saved", "paused"].includes(phase);

        $("gps-training-type").disabled =
            busy || phase !== "ready";

        $("btn-recenter").disabled =
            !liveMap || !state.lastFix;

        $("btn-fit-track").disabled =
            !liveMap || !state.lastFix;

        $("save-session-btn").disabled =
            busy || !canSave() || activeTracking();

        $("reset-session-btn").disabled = busy;
    }


    // ========================================================
    // 9. GPS POINT HISTORY
    // ========================================================

    function rememberPoint(fix) {
        if (!canStoreGps())
            return;

        if (
            state.lastPointTime !== null &&
            fix.timestamp - state.lastPointTime <
                state.pointIntervalMs
        ) return;

        state.lastPointTime = fix.timestamp;

        state.points.push({
            latitude: fix.lat,
            longitude: fix.lng,
            accuracy_m: fix.accuracy,
            recorded_at:
                new Date(fix.timestamp).toISOString()
        });

        // Limit memory during long runs.
        if (state.points.length >= 10000) {
            state.points = state.points.filter(
                (_, index) =>
                    index % 2 === 0 ||
                    index === state.points.length - 1
            );

            state.pointIntervalMs *= 2;
        }
    }


    // ========================================================
    // 10. GPS CALLBACKS
    // ========================================================

    function onGpsFix(fix) {
        if (!activeTracking() || !canTrack())
            return;

        const firstFix =
            state.phase === "acquiring";

        const result = distanceMeter.add(fix);

        if (!result.accepted) {
            state.speedMps = null;

            renderLiveStats();
            return;
        }

        if (firstFix) {
            state.phase = "running";

            startClock();

            liveMap?.startTrackSegment();

        } else if (result.reanchored) {
            // Do not invent distance across GPS interruptions.
            invalidateSplits();

            liveMap?.startTrackSegment();
        }

        state.lastAcceptedAt = Date.now();
        state.lastFix = fix;
        state.speedMps = result.speedMps;

        const nextDistance =
            state.distanceM + result.deltaM;

        if (nextDistance > Runs.MAX_DISTANCE_M) {
            finishTraining();

            gpsFeedback(
                "Dostignuto je maksimalno trajanje ili distanca sesije."
            );

            return;
        }

        state.distanceM = nextDistance;

        const activeMs = elapsedMs();

        // Update only on actual measured movement.
        if (
            result.deltaM > 0 &&
            !state.splitWarning
        ) {
            const updated = splitMeter.update(
                state.distanceM,
                activeMs
            );

            if (!updated) {
                invalidateSplits();

            } else {
                state.splits = splitMeter.finish(
                    state.distanceM,
                    activeMs
                );
            }
        }

        state.pointCount++;

        rememberPoint(fix);

        liveMap?.setRunner(fix);
        liveMap?.addTrackPoint(fix);

        text("live-lat", fix.lat.toFixed(5));
        text("live-lng", fix.lng.toFixed(5));

        text(
            "live-accuracy",
            `${Math.round(fix.accuracy)} m`
        );

        renderLiveStats();
        renderControls();
    }

    function onGpsSignal(signal) {
        state.signal = signal;

        if (signal !== "ok")
            state.speedMps = null;

        if (
            signal === "lost" &&
            state.phase === "running"
        ) {
            invalidateSplits();
        }

        renderLiveStats();
    }

    function onGpsError(code) {
        if (activeTracking())
            pauseTraining();

        gpsFeedback(
            code === "denied"
                ? "Pregledač nije dozvolio pristup lokaciji."
                : "GPS trenutno nije dostupan. Proveri dozvole i HTTPS vezu.",
            "error"
        );
    }


    // ========================================================
    // 11. RESET TRAINING
    // ========================================================

    function resetTraining() {
        tracker?.stop();

        stopClock();
        releaseWakeLock();

        distanceMeter.reset();
        splitMeter.reset();

        state.phase = "ready";
        state.signal = "idle";

        state.runId = null;
        state.startedAt = null;

        state.distanceM = 0;
        state.accumulatedMs = 0;
        state.runningSince = null;

        state.speedMps = null;

        state.pointCount = 0;
        state.pointIntervalMs = 3000;

        clearPreciseHistory();

        state.splits = [];
        state.splitWarning = false;

        state.lastFix = null;
        state.lastAcceptedAt = null;

        liveMap?.reset();

        text("live-lat", "—");
        text("live-lng", "—");
        text("live-accuracy", "—");

        gpsFeedback("");

        renderLiveStats();
        renderControls();
    }


    // ========================================================
    // 12. START / RESUME
    // ========================================================

    async function startTraining() {
        if (
            state.starting ||
            state.saving ||
            state.loggingOut ||
            !["ready", "paused"].includes(state.phase)
        ) return;

        state.starting = true;
        renderControls();

        try {
            await refreshPrivacy();

            if (leaving || state.loggingOut)
                return;

            if (!canTrack()) {
                throw new Error("LOCATION_CONSENT_REQUIRED");
            }

            if (!GPS.isSupported()) {
                throw new Error("SECURE_CONTEXT_REQUIRED");
            }

            if (state.phase === "ready") {
                resetTraining();

                state.runId = Runs.createRunId();

                state.startedAt =
                    new Date().toISOString();

                state.trainingType =
                    $("gps-training-type").value;
            }

            // New GPS anchor after starting or resuming.
            distanceMeter.reset();

            state.lastAcceptedAt = null;
            state.speedMps = null;

            state.phase = "acquiring";
            state.signal = "acquiring";

            gpsFeedback(
                "Čekanje dovoljno preciznog GPS signala..."
            );

            tracker.start();

            if (activeTracking()) {
                requestWakeLock();

                gpsFeedback("");
            }

        } catch (error) {
            gpsFeedback(
                error?.message === "LOCATION_CONSENT_REQUIRED"
                    ? "Praćenje lokacije nije dozvoljeno na profilu."
                    : errorMessage(error),
                "error"
            );

        } finally {
            state.starting = false;

            renderControls();
            renderLiveStats();
        }
    }


    // ========================================================
    // 13. PAUSE / FINISH
    // ========================================================

    function pauseTraining() {
        if (!activeTracking())
            return;

        stopClock();

        state.phase = "paused";
        state.speedMps = null;

        tracker?.stop();

        distanceMeter.reset();

        state.lastAcceptedAt = null;

        releaseWakeLock();

        renderLiveStats();
        renderControls();
    }

    function finishTraining() {
        if (
            !["running", "acquiring", "paused"]
                .includes(state.phase)
        ) return;

        stopClock();

        state.phase = "finished";

        tracker?.stop();

        state.speedMps = null;

        releaseWakeLock();

        if (!state.splitWarning) {
            state.splits = splitMeter.finish(
                state.distanceM,
                elapsedMs()
            );
        } else {
            state.splits = [];
        }

        liveMap?.fitTrack();

        gpsFeedback(
            state.distanceM >= 1
                ? "Trening je završen. Možeš sačuvati rezultat."
                : "Nema dovoljno pređene distance za čuvanje treninga."
        );

        renderLiveStats();
        renderControls();
    }


    // ========================================================
    // 14. SAVE GPS TRAINING
    // ========================================================

    async function saveGpsTraining() {
        if (
            state.saving ||
            state.loggingOut ||
            state.phase !== "finished" ||
            !state.runId
        ) return;

        state.saving = true;

        renderControls();

        try {
            const result = await Runs.saveRun(db, {
                runId: state.runId,
                userId: state.user.id,

                source: "gps",

                trainingType: state.trainingType,

                startedAt: state.startedAt,

                distanceM: state.distanceM,
                durationMs: elapsedMs(),

                splits: state.splits,
                gpsPoints: state.points
            });

            state.phase = "saved";

            clearPreciseHistory();

            let message = result.already_saved
                ? "Ovaj trening je već sačuvan."
                : "GPS trening je uspešno sačuvan.";

            if (result.gpsHistoryOmitted) {
                message += " Precizna GPS istorija nije sačuvana zbog podešavanja privatnosti.";
            }

            gpsFeedback(message, "success");

            await loadHistory(true);

        } catch (error) {
            // Preserve runId and session data for safe retry.
            gpsFeedback(
                errorMessage(error),
                "error"
            );

        } finally {
            state.saving = false;

            await refreshPrivacy();

            renderControls();
            renderLiveStats();
        }
    }


    // ========================================================
    // 15. GPS BUTTON EVENTS
    // ========================================================

    $("btn-start-gps").addEventListener(
        "click",
        startTraining
    );

    $("btn-pause-gps").addEventListener(
        "click",
        pauseTraining
    );

    $("btn-stop-gps").addEventListener(
        "click",
        finishTraining
    );

    $("btn-save-gps-run").addEventListener(
        "click",
        saveGpsTraining
    );

    $("btn-reset-gps").addEventListener("click", () => {
        if (state.saving || state.starting)
            return;

        if (
            state.phase !== "saved" &&
            state.runId &&
            !window.confirm(
                "Nesačuvani rezultat će biti izgubljen. Pokrenuti novi trening?"
            )
        ) return;

        resetTraining();
    });


    // ========================================================
    // 16. MANUAL TRAINING FORM
    // ========================================================

    function resetManualForm() {
        $("manual-training-form").reset();

        $("training-type").value = "easy_run";

        $("started-at").value =
            localDateTime();

        manualRetry = null;

        updateManualStats();
    }

    function updateManualStats() {
        const meters =
            Number($("distance-km").value) * 1000;

        const seconds =
            parseDuration($("duration-input").value);

        $("avg-pace-input").value =
            paceLabel(
                Runs.averagePaceSec(
                    meters,
                    seconds * 1000
                )
            );

        $("avg-speed-input").value =
            speedLabel(
                Runs.averageSpeedKmh(
                    meters,
                    seconds * 1000
                )
            );
    }

    $("btn-toggle-manual").addEventListener("click", () => {
        const drawer = $("manual-drawer");

        drawer.hidden = !drawer.hidden;

        $("btn-toggle-manual").setAttribute(
            "aria-expanded",
            String(!drawer.hidden)
        );

        text(
            "btn-toggle-manual",
            drawer.hidden
                ? "Ručni unos treninga"
                : "Zatvori ručni unos"
        );
    });

    $("reset-session-btn").addEventListener("click", () => {
        resetManualForm();
        formFeedback("");
    });

    $("distance-km").addEventListener(
        "input",
        updateManualStats
    );

    $("duration-input").addEventListener(
        "input",
        updateManualStats
    );

    $("manual-training-form").addEventListener(
        "submit",
        async event => {

            event.preventDefault();

            if (
                state.saving ||
                state.starting ||
                state.loggingOut ||
                activeTracking()
            ) return;

            formFeedback("");

            const meters = Math.round(
                Number($("distance-km").value) * 1000
            );

            const seconds = parseDuration(
                $("duration-input").value
            );

            const started = new Date(
                $("started-at").value
            );

            const effortRaw =
                $("perceived-effort-input").value;

            const effort = effortRaw === ""
                ? null
                : Number(effortRaw);

            if (
                !Number.isFinite(meters) ||
                meters < 1 ||
                meters > Runs.MAX_DISTANCE_M
            ) {
                formFeedback(
                    "Unesi ispravnu distancu do 300 km.",
                    "error"
                );

                return;
            }

            if (
                !Number.isFinite(seconds) ||
                seconds < 1 ||
                seconds > Runs.MAX_DURATION_SEC
            ) {
                formFeedback(
                    "Unesi trajanje u formatu mm:ss ili hh:mm:ss.",
                    "error"
                );

                return;
            }

            if (!Number.isFinite(started.getTime())) {
                formFeedback(
                    "Izaberi datum i vreme početka.",
                    "error"
                );

                return;
            }

            const payload = {
                userId: state.user.id,

                source: "manual",

                trainingType:
                    $("training-type").value,

                startedAt:
                    started.toISOString(),

                distanceM: meters,
                durationMs: seconds * 1000,

                perceivedEffort: effort,

                notes:
                    $("notes-input").value.trim() || null,

                splits: [],
                gpsPoints: []
            };

            state.saving = true;

            renderControls();

            text("save-session-btn", "Čuvanje...");

            try {
                const signature =
                    JSON.stringify(payload);

                // Identical retry keeps the same UUID.
                if (
                    !manualRetry ||
                    manualRetry.signature !== signature
                ) {
                    manualRetry = {
                        signature,
                        runId: Runs.createRunId()
                    };
                }

                const result = await Runs.saveRun(db, {
                    ...payload,
                    runId: manualRetry.runId
                });

                formFeedback(
                    result.already_saved
                        ? "Ovaj trening je već sačuvan."
                        : "Trening je uspešno sačuvan.",
                    "success"
                );

                resetManualForm();

                await loadHistory(true);

            } catch (error) {
                formFeedback(
                    errorMessage(error),
                    "error"
                );

            } finally {
                state.saving = false;

                text(
                    "save-session-btn",
                    "Sačuvaj trening"
                );

                await refreshPrivacy();

                renderControls();
            }
        }
    );


    // ========================================================
    // 17. TRAINING HISTORY
    // ========================================================

    const SESSION_COLUMNS =
        "id,started_at,distance_m,duration_sec," +
        "training_type,perceived_effort,notes,source";

    async function loadHistory(reset = false) {
        if (!state.user || state.historyLoading)
            return;

        state.historyLoading = true;

        $("btn-load-more-sessions").disabled = true;

        try {
            const from = reset
                ? 0
                : state.sessions.length;

            const { data, error, count } = await db

                .from("training_sessions")

                .select(SESSION_COLUMNS, {
                    count: "exact"
                })

                .eq("user_id", state.user.id)

                .order("started_at", {
                    ascending: false
                })

                .order("id", {
                    ascending: false
                })

                .range(from, from + PAGE_SIZE - 1);

            if (error)
                throw error;

            const rows = Array.isArray(data)
                ? data
                : [];

            if (reset) {
                state.sessions = rows;

            } else {
                const ids = new Set(
                    state.sessions.map(s => s.id)
                );

                state.sessions.push(
                    ...rows.filter(s => !ids.has(s.id))
                );
            }

            state.historyTotal =
                count ?? state.sessions.length;

            state.historyHasMore =
                state.sessions.length < state.historyTotal &&
                rows.length > 0;

            renderHistory();

        } catch {
            if (!state.sessions.length) {
                $("sessions-empty").hidden = false;

                $("sessions-empty").textContent =
                    "Istorija treninga trenutno nije dostupna.";
            }

        } finally {
            state.historyLoading = false;

            $("btn-load-more-sessions").disabled = false;
        }
    }

    function renderHistory() {
        const list = $("all-sessions-list");

        list.replaceChildren();

        text(
            "sessions-count-label",
            `${state.historyTotal} treninga`
        );

        $("sessions-empty").hidden =
            state.sessions.length > 0;

        $("sessions-empty").textContent =
            "Još uvek nema sačuvanih treninga.";

        list.hidden = state.sessions.length === 0;

        for (const session of state.sessions) {

            const li = document.createElement("li");

            const button = createElement(
                "button",
                "session-list-item"
            );

            button.type = "button";

            if (
                state.selectedSession?.id === session.id
            ) {
                button.classList.add("is-selected");
            }

            const main = createElement(
                "div",
                "session-list-item__main"
            );

            main.append(

                createElement(
                    "span",
                    "session-list-item__title",
                    TRAINING_TYPES[session.training_type] ??
                        "Trening"
                ),

                createElement(
                    "span",
                    "session-list-item__meta",
                    dateLabel(session.started_at)
                )
            );

            if (session.source === "demo") {
                main.append(
                    createElement(
                        "span",
                        "session-demo-label",
                        "Simulirani trening"
                    )
                );
            }

            const stats = createElement(
                "div",
                "session-list-item__stats"
            );

            stats.append(

                createElement(
                    "span",
                    "",
                    distanceLabel(session.distance_m)
                ),

                createElement(
                    "span",
                    "",
                    paceLabel(
                        Runs.averagePaceSec(
                            session.distance_m,
                            session.duration_sec * 1000
                        )
                    )
                )
            );

            button.append(main, stats);

            button.addEventListener("click", () => {
                selectSession(session);
            });

            li.append(button);
            list.append(li);
        }

        $("btn-load-more-sessions").hidden =
            !state.historyHasMore;
    }

    $("btn-load-more-sessions").addEventListener(
        "click",
        () => loadHistory(false)
    );


    // ========================================================
    // 18. SELECTED SESSION DETAILS
    // ========================================================

    function renderSelectedSession(session) {
        const card = $("selected-session-card");

        card.replaceChildren();

        const title = createElement(
            "h3",
            "selected-session-title",
            TRAINING_TYPES[session.training_type] ??
                "Trening"
        );

        const meta = createElement(
            "p",
            "selected-session-meta",
            `${dateLabel(session.started_at)} · ${
                SOURCE_LABELS[session.source] ?? "Trening"
            }`
        );

        const stats = createElement(
            "div",
            "selected-session-grid"
        );

        const values = [
            [
                "Distanca",
                distanceLabel(session.distance_m)
            ],
            [
                "Trajanje",
                clock(session.duration_sec * 1000)
            ],
            [
                "Prosečna brzina",
                speedLabel(
                    Runs.averageSpeedKmh(
                        session.distance_m,
                        session.duration_sec * 1000
                    )
                )
            ],
            [
                "Prosečan tempo",
                paceLabel(
                    Runs.averagePaceSec(
                        session.distance_m,
                        session.duration_sec * 1000
                    )
                )
            ],
            [
                "Osećaj napora",
                session.perceived_effort
                    ? `${session.perceived_effort} / 10`
                    : "Nije uneto"
            ],
            [
                "Izvor",
                SOURCE_LABELS[session.source] ?? "Nepoznat"
            ]
        ];

        for (const [label, value] of values) {
            const item = createElement(
                "div",
                "selected-session-stat"
            );

            item.append(
                createElement("span", "", label),
                createElement("strong", "", value)
            );

            stats.append(item);
        }

        const notes = createElement(
            "p",
            "selected-session-notes",
            session.notes || "Nema beleški."
        );

        card.append(title, meta, stats, notes);

        $("selected-session-section").hidden = false;
    }

    async function selectSession(session) {
        const version = ++state.selectionVersion;

        state.selectedSession = session;

        clearHistoryMap();

        renderSelectedSession(session);
        renderHistory();

        $("selected-splits-wrapper").hidden = true;
        $("selected-splits-empty").hidden = false;

        text(
            "selected-splits-empty",
            "Učitavanje segmentne statistike..."
        );

        text("selected-splits-count", "—");

        $("btn-load-history-route").disabled =
            session.source !== "gps";

        text(
            "history-route-status",
            session.source === "gps"
                ? "Klikni za učitavanje sačuvane GPS putanje."
                : "Ovaj trening nema stvarnu GPS putanju."
        );

        $("selected-session-section").scrollIntoView({
            block: "nearest"
        });

        try {
            const { data, error } = await db

                .from("training_splits")

                .select(
                    "split_index,start_distance_m," +
                    "end_distance_m,duration_ms"
                )

                .eq("user_id", state.user.id)

                .eq("session_id", session.id)

                .order("split_index", {
                    ascending: true
                });

            if (version !== state.selectionVersion)
                return;

            if (error)
                throw error;

            const rows = Array.isArray(data)
                ? data
                : [];

            renderSplitTable(
                "selected-splits-body",
                rows
            );

            text(
                "selected-splits-count",
                `${rows.length} segmenata`
            );

            $("selected-splits-wrapper").hidden =
                rows.length === 0;

            $("selected-splits-empty").hidden =
                rows.length > 0;

            text(
                "selected-splits-empty",
                "Nema sačuvane statistike po kilometrima."
            );

        } catch {
            if (version !== state.selectionVersion)
                return;

            text(
                "selected-splits-empty",
                "Segmentna statistika trenutno nije dostupna."
            );
        }
    }

    $("close-selected-btn").addEventListener("click", () => {
        state.selectionVersion++;

        state.selectedSession = null;

        clearHistoryMap();

        $("selected-session-section").hidden = true;

        renderHistory();
    });


    // ========================================================
    // 19. LOAD SAVED GPS ROUTE
    // ========================================================

    $("btn-load-history-route").addEventListener(
        "click",
        async () => {

            const session = state.selectedSession;

            if (!session || session.source !== "gps")
                return;

            const button = $("btn-load-history-route");

            const version = state.selectionVersion;

            button.disabled = true;

            try {
                await refreshPrivacy();

                if (
                    !canStoreGps() ||
                    state.selectedSession?.id !== session.id ||
                    version !== state.selectionVersion
                ) {
                    text(
                        "history-route-status",
                        "Prikaz GPS istorije zahteva aktivne dozvole privatnosti."
                    );

                    return;
                }

                text(
                    "history-route-status",
                    "Učitavanje GPS putanje..."
                );

                const points = [];

                // Supabase can limit each response to 1000 rows.
                for (let offset = 0; offset < 10000; offset += 1000) {

                    const { data, error } = await db

                        .from("gps_points")

                        .select(
                            "latitude,longitude,recorded_at"
                        )

                        .eq("user_id", state.user.id)

                        .eq("session_id", session.id)

                        .order("recorded_at", {
                            ascending: true
                        })

                        .order("id", {
                            ascending: true
                        })

                        .range(offset, offset + 999);

                    if (
                        version !== state.selectionVersion ||
                        !canStoreGps()
                    ) return;

                    if (error)
                        throw error;

                    const rows = Array.isArray(data)
                        ? data
                        : [];

                    points.push(...rows);

                    if (rows.length < 1000)
                        break;
                }

                if (!points.length) {
                    text(
                        "history-route-status",
                        "Nema sačuvanih GPS koordinata."
                    );

                    return;
                }

                clearHistoryMap();

                $("history-map-wrapper").hidden = false;

                historyMap = Maps?.createMap(
                    $("history-map"),
                    { tilesEnabled: false }
                ) ?? null;

                if (!historyMap) {
                    $("history-map-wrapper").hidden = true;

                    text(
                        "history-route-status",
                        "Mapa trenutno nije dostupna."
                    );

                    return;
                }

                let previousTime = null;

                for (const p of points) {
                    const point = {
                        lat: p.latitude,
                        lng: p.longitude
                    };

                    if (!GPS.isValidPoint(point))
                        continue;

                    const time = Date.parse(p.recorded_at);

                    if (
                        previousTime !== null &&
                        time - previousTime > 20000
                    ) {
                        historyMap.startTrackSegment();
                    }

                    historyMap.addTrackPoint(point);

                    previousTime = time;
                }

                historyMap.invalidate();
                historyMap.fitTrack();

                text(
                    "history-route-status",
                    `Učitano ${points.length} GPS tačaka.` +
                    (
                        points.length >= 10000
                            ? " Prikaz je ograničen na prvih 10.000 tačaka."
                            : ""
                    )
                );

            } catch {
                text(
                    "history-route-status",
                    "Nije moguće učitati GPS putanju."
                );

            } finally {
                if (
                    state.selectedSession?.id === session.id
                ) {
                    button.disabled = false;
                }
            }
        }
    );

    $("history-map-tiles-enabled").addEventListener(
        "change",
        () => {

            if (!canStoreGps()) {
                $("history-map-tiles-enabled").checked = false;

                return;
            }

            historyMap?.setTilesEnabled(
                $("history-map-tiles-enabled").checked
            );
        }
    );


    // ========================================================
    // 20. SESSION LINK FROM HOME PAGE
    // ========================================================

    async function openSessionFromUrl() {
        const id = new URLSearchParams(
            window.location.search
        ).get("session");

        if (
            !id ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
                .test(id)
        ) return;

        let session = state.sessions.find(
            item => item.id === id
        );

        if (!session) {
            const { data, error } = await db

                .from("training_sessions")

                .select(SESSION_COLUMNS)

                .eq("user_id", state.user.id)

                .eq("id", id)

                .maybeSingle();

            if (!error)
                session = data;
        }

        if (session)
            await selectSession(session);
    }


    // ========================================================
    // 21. VISIBILITY AND PRIVACY CHECKS
    // ========================================================

    document.addEventListener("visibilitychange", () => {
        if (
            document.visibilityState === "visible" &&
            state.user &&
            !leaving
        ) {
            refreshPrivacy();

            if (activeTracking())
                requestWakeLock();

            liveMap?.invalidate();
            historyMap?.invalidate();
        }
    });

    window.addEventListener("beforeunload", event => {
        if (
            !leaving &&
            state.runId &&
            !["ready", "saved"].includes(state.phase)
        ) {
            event.preventDefault();
            event.returnValue = "";
        }
    });

    window.addEventListener("pagehide", () => {
        if (activeTracking())
            pauseTraining();
    });


    // ========================================================
    // 22. LOGOUT
    // ========================================================

    $("logout").addEventListener("click", async () => {
        if (
            state.saving ||
            state.starting ||
            state.loggingOut
        ) return;

        if (
            state.runId &&
            state.phase !== "saved" &&
            !window.confirm(
                "Imaš nesačuvan trening. Da li želiš da se odjaviš?"
            )
        ) return;

        state.loggingOut = true;

        $("logout").disabled = true;

        if (activeTracking())
            pauseTraining();

        renderControls();

        try {
            const { error } = await db.auth.signOut();

            if (error)
                throw error;

            leaving = true;

            clearInterval(privacyTimer);

            clearPreciseHistory();

            liveMap?.destroy();
            clearHistoryMap();

            location.replace("index.html");

        } catch {
            state.loggingOut = false;

            $("logout").disabled = false;

            showStatus(
                "training-status",
                "Odjava nije uspela.",
                "error"
            );

            renderControls();
        }
    });


    // ========================================================
    // 23. INITIALIZATION
    // ========================================================

    async function initTrainingPage() {
        if (typeof db === "undefined" || !db) {
            location.replace("index.html");

            return;
        }

        if (!GPS || !Runs) {
            showStatus(
                "training-status",
                "Nedostaju zajednički moduli treninga.",
                "error"
            );

            return;
        }

        try {
            const { data, error } = await db.auth.getUser();

            if (
                error ||
                !data?.user ||
                data.user.is_anonymous === true
            ) {
                location.replace("index.html");

                return;
            }

            state.user = data.user;

            text(
                "account-email",
                state.user.email
                    ? `Prijavljen kao ${state.user.email}`
                    : "Prijavljen korisnik"
            );

            distanceMeter = GPS.createDistanceMeter();
            splitMeter = Runs.createSplitMeter();

            tracker = GPS.createTracker({
                onFix: onGpsFix,
                onSignal: onGpsSignal,
                onError: onGpsError
            });

            $("training-content").hidden = false;

            showStatus("training-status", "");

            initMap();

            resetManualForm();

            await refreshPrivacy();

            renderLiveStats();
            renderControls();

            await loadHistory(true);

            await openSessionFromUrl();

            privacyTimer = setInterval(() => {
                if (
                    state.user &&
                    !leaving &&
                    (
                        activeTracking() ||
                        state.selectedSession?.source === "gps"
                    )
                ) {
                    void refreshPrivacy();
                }
            }, PRIVACY_CHECK_MS);

            db.auth.onAuthStateChange((event, session) => {
                if (
                    event === "SIGNED_OUT" ||
                    (
                        session?.user &&
                        session.user.id !== state.user.id
                    )
                ) {
                    leaving = true;

                    tracker?.stop();

                    stopClock();
                    releaseWakeLock();

                    clearInterval(privacyTimer);

                    clearPreciseHistory();

                    location.replace("index.html");
                }
            });

        } catch {
            showStatus(
                "training-status",
                "Nije moguće učitati stranicu treninga.",
                "error"
            );
        }
    }

    initTrainingPage();

})();
