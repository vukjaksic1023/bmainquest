/* BMainQuest - Marathon page.
   Requires gps.js, map.js, run-data.js. */

(function () {

    "use strict";

    /* ============================================================
       01. CONSTANTS AND ELEMENTS
    ============================================================ */

    const STANDARD_MARATHON_M = 42195;

    const STORAGE_PREFIX = "bmq-marathon-session:";
    const STORAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
    const STORAGE_INTERVAL_MS = 5000;

    const POINT_MIN_INTERVAL_MS = 3000;
    const POINT_LIMIT = 10000;

    const Runs = window.BMQRunData;

    if (!Runs || !window.BMQGps || !window.BMQMap) {
        document.getElementById("marathon-status").textContent =
            "Nedostaju zajednički moduli.";
        return;
    }

    const ROUTE_MATCH_OFFSET_M = 60;
    const ROUTE_RELOCK_AFTER_M = 500;

    const MIN_DISTANCE_FOR_PACE_M = 200;
    const MIN_TIME_FOR_PACE_S = 30;
    const MIN_DISTANCE_FOR_ESTIMATE_M = 1000;
    const MIN_SPEED_FOR_PACE_KMH = 2;
    const SPEED_STALE_MS = 15000;

    const SIM_PACE_SEC_PER_KM = 330;
    const SIM_TEST_LOOP_RADIUS_M = 400;

    const LOCALE = "sr-Latn-RS";

    const $ = id => document.getElementById(id);

    const el = {
        status: $("marathon-status"),
        content: $("marathon-content"),

        restoreBanner: $("restore-banner"),
        restoreDesc: $("restore-desc"),
        restoreContinue: $("restore-continue"),
        restoreDiscard: $("restore-discard"),

        simBadge: $("sim-badge"),
        sessionBadge: $("session-badge"),
        marathonSelect: $("marathon-select"),
        raceMeta: $("race-meta"),
        raceDescription: $("race-description"),

        privacyNotice: $("privacy-notice"),
        privacyTitle: $("privacy-notice-title"),
        privacyDesc: $("privacy-notice-desc"),

        progressSource: $("progress-source"),
        distance: $("m-distance"),
        progressBar: $("m-progressbar"),
        progressFill: $("m-progress-fill"),
        percent: $("m-percent"),
        remaining: $("m-remaining"),

        elapsed: $("m-elapsed"),
        currentPace: $("m-current-pace"),
        currentSpeed: $("m-current-speed"),
        averagePace: $("m-average-pace"),
        averageSpeed: $("m-average-speed"),
        estimate: $("m-estimate"),
        water: $("m-water"),
        waterName: $("m-water-name"),

        modeFieldset: $("mode-fieldset"),
        simOptions: $("sim-options"),
        simRate: $("sim-rate"),
        startButton: $("btn-start"),
        finishButton: $("btn-finish"),
        gpsLine: $("gps-line"),
        wakeLine: $("wake-line"),

        summarySection: $("summary-section"),
        summaryBadge: $("summary-badge"),
        summaryList: $("summary-list"),
        summaryFeedback: $("summary-feedback"),
        saveButton: $("btn-save"),
        historyLink: $("btn-history"),
        newButton: $("btn-new"),

        coachBadge: $("coach-badge"),
        coachMessage: $("coach-message"),

        map: $("marathon-map"),
        mapLegend: $("map-legend"),
        recenterButton: $("btn-recenter"),
        mapNote: $("map-note"),

        stationsCount: $("stations-count"),
        stationsEmpty: $("stations-empty"),
        stationsList: $("stations-list"),

        accountEmail: $("account-email"),
        logout: $("logout")
    };

    const DEFAULT_COACH_TEXT =
        el.coachMessage.textContent.trim();


    /* ============================================================
       02. STATE
    ============================================================ */

    const state = {
        user: null,
        privacy: null,
        marathons: [],
        marathon: null,
        route: null,
        stations: [],
        selectionToken: 0,

        mode: "gps",
        simRate: 10,

        phase: "ready",
        startedAtIso: null,
        runId: null,
        awaitingFix: false,
        simPositionM: null,

        splitsUnreliable: false,
        splits: [],

        accumulatedMs: 0,
        resumedAt: null,
        clockRate: 1,

        coveredM: 0,
        speedMps: null,
        lastFixRealTime: null,
        lastAccuracy: null,

        routeAlongM: null,
        coveredAtLock: 0,
        needsRelock: true,
        onRoute: false,

        points: [],
        lastPointTimestamp: null,
        pointLimitReached: false,

        restored: false,
        simEnded: false,

        saved: false,
        saving: false,
        savedSessionId: null
    };

    const meter =
        window.BMQGps.createDistanceMeter();

    const splitMeter =
        Runs.createSplitMeter();

    let privacyBusy = null;
    let lastPrivacyCheck = 0;

    let starting = false;
    let loggingOut = false;

    const tracker = window.BMQGps.createTracker({

        onFix: handleFix,

        onSignal: signal => {

            if (
                signal === "lost" &&
                state.phase === "running" &&
                !state.awaitingFix
            ) {
                invalidateSplits();
            }

            renderGpsLine();
        },

        onError: handleTrackerError

    });

    let simulator = null;
    let testLoop = null;
    let mapView = null;
    let tickTimer = null;
    let lastPersistAt = 0;
    let lastMetrics = null;


    /* ============================================================
       03. FORMATTING HELPERS
    ============================================================ */

    function setText(element, value) {

        const text = String(value);

        if (element.textContent !== text)
            element.textContent = text;
    }

    function formatNumber(value, digits) {

        return value.toLocaleString(LOCALE, {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits
        });
    }

    function formatKm(meters, digits = 2) {

        return formatNumber(
            Math.max(0, meters) / 1000,
            digits
        );
    }

    function formatClock(totalSeconds) {

        const total = Math.max(
            0,
            Math.floor(totalSeconds || 0)
        );

        const pad = n =>
            String(n).padStart(2, "0");

        return (
            `${pad(Math.floor(total / 3600))}:` +
            `${pad(Math.floor(total % 3600 / 60))}:` +
            `${pad(total % 60)}`
        );
    }

    function formatPace(secondsPerKm) {

        if (
            !Number.isFinite(secondsPerKm) ||
            secondsPerKm <= 0
        ) return "—";

        const total =
            Math.round(secondsPerKm);

        return (
            `${Math.floor(total / 60)}:` +
            `${String(total % 60).padStart(2, "0")} /km`
        );
    }

    function formatSpeed(kmh) {

        return Number.isFinite(kmh)
            ? formatNumber(kmh, 1)
            : "—";
    }

    function formatEventDate(isoDate) {

        if (!isoDate)
            return "";

        const parsed =
            new Date(`${isoDate}T00:00:00`);

        return Number.isNaN(parsed.getTime())

            ? isoDate

            : parsed.toLocaleDateString(LOCALE, {
                day: "numeric",
                month: "long",
                year: "numeric"
            });
    }

    function roundTo(value, digits) {

        if (!Number.isFinite(value))
            return null;

        const factor = 10 ** digits;

        return Math.round(value * factor) / factor;
    }

    function showPageStatus(message, type = "") {

        el.status.textContent = message;

        el.status.className = type
            ? `status ${type}`
            : "status";

        el.status.hidden = !message;
    }

    function showSummaryFeedback(message, type = "") {

        el.summaryFeedback.textContent = message;

        el.summaryFeedback.className = type
            ? `status ${type}`
            : "status";

        el.summaryFeedback.hidden = !message;
    }


    /* ============================================================
       04. PRIVACY
    ============================================================ */

    function canTrackLocation() {

        return state.privacy?.location_tracking === true;
    }

    function canSaveTraining() {

        return state.privacy?.training_data_collection === true;
    }

    function canStoreGpsHistory() {

        return canTrackLocation()
            && state.privacy?.gps_history_collection === true
            && canSaveTraining();
    }

    function invalidateSplits() {

        state.splitsUnreliable = true;

        splitMeter.invalidate();

        state.splits = [];
    }

    async function refreshPrivacy() {

        if (!state.user)
            return;

        if (privacyBusy)
            return privacyBusy;

        privacyBusy = (async () => {

            try {

                state.privacy =
                    await Runs.readPrivacy(db, state.user.id);

            } catch {

                state.privacy = null;
            }

            lastPrivacyCheck = Date.now();

            if (!canStoreGpsHistory()) {

                state.points = [];
                state.lastPointTimestamp = null;
            }

            if (!canSaveTraining())
                clearPersistedSession();

            if (
                !canTrackLocation() &&
                state.mode === "gps"
            ) {

                if (state.phase === "running")
                    pauseSession();

                mapView?.clearTrack();
                mapView?.clearRunner();
                mapView?.setTilesEnabled(false);

                $("marathon-map-tiles-enabled").checked =
                    false;

                state.lastFixRealTime = null;
            }

            renderPrivacyNotice();
            render();

            if (state.phase === "finished")
                renderSaveState();

        })().finally(() => {

            privacyBusy = null;
        });

        return privacyBusy;
    }

    function renderPrivacyNotice() {

        let title = "";
        let description = "";

        if (!canTrackLocation()) {

            title =
                "Praćenje lokacije je isključeno";

            description =
                "GPS praćenje maratona radi tek kada na profilu uključiš praćenje lokacije. Simulacija je dostupna i bez toga.";

        } else if (!canSaveTraining()) {

            title =
                "Čuvanje treninga je isključeno";

            description =
                "Maraton možeš da pratiš, ali rezultat neće moći da se sačuva dok na profilu ne uključiš prikupljanje podataka o treningu.";
        }

        el.privacyNotice.hidden = !title;

        setText(el.privacyTitle, title);
        setText(el.privacyDesc, description);
    }


    /* ============================================================
       05. MARATHONS, ROUTE AND WATER STATIONS
    ============================================================ */

    function targetDistanceM() {

        return state.marathon?.distance_m > 0
            ? state.marathon.distance_m
            : STANDARD_MARATHON_M;
    }

    function pickDefaultMarathon(marathons) {

        if (marathons.length === 0)
            return null;

        const today = new Date();

        const pad = n =>
            String(n).padStart(2, "0");

        const todayIso =
            `${today.getFullYear()}-` +
            `${pad(today.getMonth() + 1)}-` +
            `${pad(today.getDate())}`;

        return marathons.find(
            m => m.event_date >= todayIso
        ) ?? marathons[marathons.length - 1];
    }

    function populateMarathonSelect() {

        el.marathonSelect.replaceChildren();

        if (state.marathons.length === 0) {

            const option =
                document.createElement("option");

            option.value = "";

            option.textContent =
                "Nema objavljenih maratona";

            el.marathonSelect.append(option);

            el.marathonSelect.disabled = true;

            return;
        }

        for (const marathon of state.marathons) {

            const option =
                document.createElement("option");

            option.value = marathon.id;

            option.textContent =
                `${marathon.name} — ${formatEventDate(marathon.event_date)}`;

            el.marathonSelect.append(option);
        }

        el.marathonSelect.disabled = false;
    }

    function renderRaceInfo() {

        const marathon = state.marathon;

        if (!marathon) {

            setText(
                el.raceMeta,
                `Nema objavljene trke u bazi. Koristi se standardna maratonska distanca od ${formatKm(STANDARD_MARATHON_M, 3)} km, bez trase.`
            );

            el.raceDescription.hidden = true;

            return;
        }

        const parts = [

            formatEventDate(marathon.event_date),

            `${formatKm(marathon.distance_m, 3)} km`,

            state.route
                ? "trasa je dostupna"
                : "trasa još nije uneta"
        ];

        setText(el.raceMeta, parts.join(" · "));

        const description =
            typeof marathon.description === "string"
                ? marathon.description.trim()
                : "";

        el.raceDescription.hidden = !description;

        setText(el.raceDescription, description);
    }

    function renderStationsList() {

        el.stationsList.replaceChildren();

        const count = state.stations.length;

        setText(
            el.stationsCount,
            count === 1
                ? "1 stanica"
                : `${count} stanica`
        );

        el.stationsEmpty.hidden = count > 0;
        el.stationsList.hidden = count === 0;

        for (const station of state.stations) {

            const item =
                document.createElement("li");

            const name =
                document.createElement("span");

            const km =
                document.createElement("span");

            const status =
                document.createElement("span");

            item.className = "station-item";
            item.dataset.stationId = station.id;

            name.className = "station-item__name";
            km.className = "station-item__km";
            status.className = "station-item__status";

            name.textContent = station.name;

            km.textContent =
                `${formatKm(station.distance_from_start_m, 1)} km`;

            item.append(name, km, status);

            el.stationsList.append(item);
        }
    }

    function updateStationStatuses(progressM, nextStation) {

        for (const item of el.stationsList.children) {

            const station = state.stations.find(
                s => s.id === item.dataset.stationId
            );

            if (!station)
                continue;

            const status =
                item.querySelector(".station-item__status");

            let label;
            let phase;

            if (
                station.distance_from_start_m <= progressM
            ) {

                label = "Prošla";
                phase = "passed";

            } else if (
                nextStation &&
                station.id === nextStation.id
            ) {

                label =
                    `za ${formatKm(station.distance_from_start_m - progressM, 2)} km`;

                phase = "next";

            } else {

                label =
                    `za ${formatKm(station.distance_from_start_m - progressM, 1)} km`;

                phase = "ahead";
            }

            setText(status, label);

            if (item.dataset.phase !== phase)
                item.dataset.phase = phase;
        }
    }

    function applyRouteToMap() {

        if (!mapView)
            return;

        mapView.setRoute(state.route);

        mapView.setStations(
            state.stations.map(station => ({

                latitude: station.latitude,

                longitude: station.longitude,

                label:
                    `${station.name} · ${formatKm(station.distance_from_start_m, 1)} km`
            }))
        );

        if (!state.route)
            mapView.showOverview();
    }

    function renderMapNote() {

        let note = "";

        if (!mapView) {

            note =
                "Mapa trenutno nije dostupna (proveri internet vezu). Praćenje i metrike rade i bez mape.";

        } else if (
            state.mode === "sim" &&
            !state.route
        ) {

            note =
                "Simulacija koristi testnu kružnu putanju jer za izabranu trku nema unete trase.";

        } else if (!state.route) {

            note = state.marathon

                ? "Trasa za ovu trku još nije uneta u bazu. Prikazuje se samo tvoja GPS putanja."

                : "Bez objavljene trke prikazuje se samo tvoja GPS putanja.";
        }

        el.mapNote.hidden = !note;

        setText(el.mapNote, note);
    }

    async function selectMarathon(marathonId) {

        const token = ++state.selectionToken;

        const marathon = state.marathons.find(
            m => m.id === marathonId
        ) ?? null;

        state.marathon = marathon;

        state.stations = [];
        state.route = null;

        testLoop = null;

        if (marathon) {

            const points =
                window.BMQMap.parseRouteGeoJson(
                    marathon.route_geojson
                );

            const route =
                window.BMQGps.buildRoute(points);

            state.route =
                route && route.lengthM >= 100
                    ? route
                    : null;
        }

        el.marathonSelect.value =
            marathon ? marathon.id : "";

        renderRaceInfo();
        renderStationsList();
        applyRouteToMap();
        renderMapNote();
        render();

        if (!marathon)
            return;

        try {

            const { data, error } = await db

                .from("water_stations")

                .select(
                    "id, name, latitude, longitude, distance_from_start_m"
                )

                .eq("marathon_id", marathon.id)

                .order("distance_from_start_m", {
                    ascending: true
                });

            if (token !== state.selectionToken)
                return;

            if (error)
                throw error;

            state.stations =
                (Array.isArray(data) ? data : [])
                    .filter(station =>

                        Number.isFinite(station.latitude)

                        && Number.isFinite(station.longitude)

                        && Number.isFinite(
                            station.distance_from_start_m
                        )
                    );

        } catch {

            if (token !== state.selectionToken)
                return;

            state.stations = [];

            setText(
                el.stationsEmpty,
                "Stanice za vodu trenutno nije moguće učitati."
            );
        }

        renderStationsList();
        applyRouteToMap();
        render();
    }

    el.marathonSelect.addEventListener("change", () => {

        if (state.phase !== "ready")
            return;

        setText(
            el.stationsEmpty,
            "Za izabranu trku još nema unetih stanica za vodu."
        );

        selectMarathon(el.marathonSelect.value);
    });


    /* ============================================================
       06. SESSION CLOCK
    ============================================================ */

    function activeMs() {

        const running =
            state.resumedAt === null

                ? 0

                : (
                    performance.now() -
                    state.resumedAt
                ) * state.clockRate;

        return state.accumulatedMs + running;
    }

    function freezeClock() {

        state.accumulatedMs = activeMs();

        state.resumedAt = null;
    }


    /* ============================================================
       07. GPS AND SIMULATION
    ============================================================ */

    function getTestLoop() {

        if (testLoop)
            return testLoop;

        const center = {
            lat: 44.8125,
            lng: 20.4612
        };

        const points = [];

        for (let i = 0; i <= 72; i++) {

            const angle =
                i / 72 * Math.PI * 2;

            points.push({

                lat:
                    center.lat +
                    Math.cos(angle) *
                    SIM_TEST_LOOP_RADIUS_M / 111195,

                lng:
                    center.lng +
                    Math.sin(angle) *
                    SIM_TEST_LOOP_RADIUS_M /
                    (
                        111195 *
                        Math.cos(center.lat * Math.PI / 180)
                    )
            });
        }

        testLoop =
            window.BMQGps.buildRoute(points);

        return testLoop;
    }

    function beginTracking() {

        meter.reset();

        state.awaitingFix = true;
        state.simPositionM = null;
        state.needsRelock = true;
        state.speedMps = null;
        state.lastFixRealTime = null;

        if (mapView)
            mapView.startTrackSegment();

        if (state.mode === "sim") {

            const path =
                state.route ?? getTestLoop();

            const startAtM = state.route

                ? state.routeAlongM ?? 0

                : state.coveredM;

            state.simEnded = false;

            simulator = window.BMQGps.createSimulator({

                route: path,

                loop: !state.route,

                speedMps:
                    1000 / SIM_PACE_SEC_PER_KM,

                rate: state.simRate,

                startAtM,

                onFix: handleFix,

                onEnd: () => {

                    state.simEnded = true;

                    finishSession();
                }
            });

            simulator.start();

        } else {

            tracker.start();
        }

        renderGpsLine();
    }

    function endTracking() {

        tracker.stop();

        if (simulator)
            simulator.stop();

        simulator = null;

        state.speedMps = null;

        renderGpsLine();
    }

    function handleFix(fix) {

        if (
            state.phase !== "running" ||

            (
                state.mode === "gps" &&
                !canTrackLocation()
            )
        ) return;

        const result = meter.add(fix);

        if (!result.accepted) {

            if (result.reason === "accuracy")
                state.lastAccuracy = result.accuracy;

            state.speedMps = null;

            renderGpsLine();

            return;
        }

        if (state.awaitingFix) {

            state.awaitingFix = false;

            state.resumedAt = performance.now();

        } else if (
            result.reanchored &&
            state.mode === "gps"
        ) {

            invalidateSplits();

            mapView?.startTrackSegment();
        }

        let deltaM = result.deltaM;

        // Simulated distance follows the simulated path.

        if (state.mode === "sim" && simulator) {

            const pos =
                simulator.positionM;

            const length =
                (state.route ?? getTestLoop()).lengthM;

            deltaM = state.simPositionM === null

                ? 0

                : pos - state.simPositionM;

            if (deltaM < 0 && !state.route) {

                deltaM += length;

                mapView?.startTrackSegment();
            }

            state.simPositionM = pos;
        }

        if (
            state.coveredM + deltaM > Runs.MAX_DISTANCE_M ||

            activeMs() > Runs.MAX_DURATION_SEC * 1000
        ) {

            invalidateSplits();

            finishSession();

            return;
        }

        state.coveredM += Math.max(0, deltaM);

        if (
            deltaM > 0 &&
            !state.splitsUnreliable
        ) {

            const t = activeMs();

            if (!splitMeter.update(state.coveredM, t)) {

                invalidateSplits();

            } else {

                state.splits =
                    splitMeter.finish(state.coveredM, t);
            }
        }

        state.speedMps = result.speedMps;

        state.lastAccuracy = result.accuracy;

        state.lastFixRealTime = performance.now();

        const point = {
            lat: fix.lat,
            lng: fix.lng
        };

        if (
            state.mode === "sim" &&
            state.route &&
            simulator
        ) {

            state.routeAlongM =
                simulator.positionM;

            state.onRoute = true;

            mapView?.setCompleted(
                state.route,
                state.routeAlongM
            );

        } else {

            updateRouteProgress(
                point,
                result.accuracy
            );
        }

        if (mapView) {

            mapView.addTrackPoint(point);

            mapView.setRunner(point);
        }

        recordPoint(fix, result.accuracy);

        render();

        persistSession(false);
    }

    function handleTrackerError(code) {

        if (state.phase !== "running")
            return;

        pauseSession();

        setText(
            el.gpsLine,

            code === "denied"

                ? "Dozvola za lokaciju je odbijena. Dozvoli lokaciju za ovaj sajt u podešavanjima pregledača, pa nastavi."

                : "Ovaj pregledač ne podržava GPS ili stranica nije otvorena preko HTTPS veze."
        );

        el.gpsLine.dataset.tone = "error";
    }

    function recordPoint(fix, accuracy) {

        if (
            state.mode !== "gps" ||
            !canStoreGpsHistory()
        ) return;

        if (state.points.length >= POINT_LIMIT) {

            state.pointLimitReached = true;

            return;
        }

        if (
            state.lastPointTimestamp !== null &&

            fix.timestamp - state.lastPointTimestamp
                < POINT_MIN_INTERVAL_MS
        ) return;

        state.lastPointTimestamp = fix.timestamp;

        state.points.push({

            latitude: fix.lat,

            longitude: fix.lng,

            accuracy_m:

                Number.isFinite(accuracy) &&
                accuracy >= 0

                    ? accuracy

                    : null,

            recorded_at:
                new Date(fix.timestamp).toISOString()
        });
    }


    /* ============================================================
       08. ROUTE PROGRESS
    ============================================================ */

    function updateRouteProgress(point, accuracy) {

        const route =
            state.mode === "sim" && !state.route

                ? null

                : state.route;

        if (!route)
            return;

        const maxOffsetM =

            ROUTE_MATCH_OFFSET_M +

            Math.min(
                Number.isFinite(accuracy) ? accuracy : 0,
                50
            );

        const fromM = state.routeAlongM === null

            ? 0

            : Math.max(0, state.routeAlongM - 100);

        let hit;

        if (
            state.needsRelock ||
            state.routeAlongM === null
        ) {

            hit = window.BMQGps.locateOnRoute(
                route,
                point,
                {
                    fromM,
                    toM: route.lengthM,
                    mode: "earliest",
                    maxOffsetM
                }
            );

        } else {

            hit = window.BMQGps.locateOnRoute(
                route,
                point,
                {
                    fromM,

                    toM:
                        state.routeAlongM +

                        (
                            state.coveredM -
                            state.coveredAtLock
                        ) * 1.3 + 300,

                    mode: "nearest",

                    maxOffsetM
                }
            );
        }

        if (hit) {

            state.routeAlongM =
                state.routeAlongM === null

                    ? hit.alongM

                    : Math.max(
                        state.routeAlongM,
                        hit.alongM
                    );

            state.coveredAtLock =
                state.coveredM;

            state.needsRelock = false;

            state.onRoute = true;

        } else {

            state.onRoute = false;

            if (
                state.coveredM -
                state.coveredAtLock >
                ROUTE_RELOCK_AFTER_M
            ) {

                state.needsRelock = true;
            }
        }

        if (mapView) {

            mapView.setCompleted(
                route,
                state.routeAlongM
            );
        }
    }

    function routeProgressM() {

        if (
            !state.route ||
            state.routeAlongM === null
        ) return null;

        return state.routeAlongM *
            targetDistanceM() /
            state.route.lengthM;
    }


    /* ============================================================
       09. METRICS AND AI DATA
    ============================================================ */

    function speedIsFresh() {

        if (
            state.phase !== "running" ||
            state.lastFixRealTime === null
        ) return false;

        if (state.mode === "sim")
            return !state.simEnded;

        return (

            performance.now() -
            state.lastFixRealTime <= SPEED_STALE_MS

            && tracker.signal === "ok"
        );
    }

    function computeMetrics() {

        const elapsedSeconds =
            activeMs() / 1000;

        const target =
            targetDistanceM();

        const routeProgress =
            routeProgressM();

        const progressSource =
            routeProgress === null
                ? "gps"
                : "route";

        const progressM = Math.min(

            target,

            Math.max(
                0,
                routeProgress ?? state.coveredM
            )
        );

        const remainingM =
            Math.max(0, target - progressM);

        const averagePace =

            state.coveredM >= MIN_DISTANCE_FOR_PACE_M

            && elapsedSeconds >= MIN_TIME_FOR_PACE_S

                ? elapsedSeconds /
                    (state.coveredM / 1000)

                : null;

        const averageSpeedKmh =
            averagePace
                ? 3600 / averagePace
                : null;

        const currentSpeedKmh =

            speedIsFresh() &&
            Number.isFinite(state.speedMps)

                ? state.speedMps * 3.6

                : null;

        const currentPace =

            currentSpeedKmh !== null

            && currentSpeedKmh >= MIN_SPEED_FOR_PACE_KMH

                ? 3600 / currentSpeedKmh

                : null;

        const estimate =

            averagePace !== null

            && state.coveredM >= MIN_DISTANCE_FOR_ESTIMATE_M

                ? elapsedSeconds +
                    averagePace * remainingM / 1000

                : null;

        const nextStation =
            state.stations.find(
                s => s.distance_from_start_m > progressM
            ) ?? null;

        return {

            elapsedSeconds,
            target,
            progressM,
            progressSource,
            remainingM,

            averagePace,
            averageSpeedKmh,

            currentSpeedKmh,
            currentPace,

            estimate,

            nextStation,

            nextStationDistanceM:

                nextStation

                    ? nextStation.distance_from_start_m -
                        progressM

                    : null
        };
    }

    // AI metrics contain no precise GPS coordinates.

    function buildAiMetrics(m) {

        return Object.freeze({

            distanceKm:
                roundTo(state.coveredM / 1000, 3),

            progressM:
                m.progressM,

            targetDistanceM:
                m.target,

            gpsDistanceM:
                state.coveredM,

            speedFresh:
                speedIsFresh(),

            personalizationAllowed:

                canSaveTraining()

                && state.privacy?.ai_personalization === true,

            elapsedSeconds:
                Math.floor(m.elapsedSeconds),

            currentSpeedKmh:
                roundTo(m.currentSpeedKmh, 1),

            currentPaceSecPerKm:
                roundTo(m.currentPace, 0),

            averagePaceSecPerKm:
                roundTo(m.averagePace, 0),

            remainingDistanceKm:
                roundTo(m.remainingM / 1000, 3),

            nextWaterStationDistanceKm:

                roundTo(

                    m.nextStationDistanceM === null

                        ? null

                        : m.nextStationDistanceM / 1000,

                    3
                ),

            trackingActive:

                state.phase === "running"

                && (
                    tracker.active ||
                    Boolean(simulator?.active)
                ),

            averageSpeedKmh:
                roundTo(m.averageSpeedKmh, 1),

            estimatedFinishSeconds:
                roundTo(m.estimate, 0),

            targetDistanceKm:
                roundTo(m.target / 1000, 3),

            progressPercent:
                roundTo(m.progressM / m.target * 100, 1),

            progressSource:
                m.progressSource,

            onRoute:
                state.route ? state.onRoute : null,

            nextWaterStationName:

                m.nextStation
                    ? m.nextStation.name
                    : null,

            marathonId:

                state.marathon
                    ? state.marathon.id
                    : null,

            marathonName:

                state.marathon
                    ? state.marathon.name
                    : null,

            gpsSignal:

                state.mode === "sim"
                    ? "simulated"
                    : tracker.signal,

            sessionState:
                state.phase,

            simulated:
                state.mode === "sim",

            updatedAt:
                new Date().toISOString()
        });
    }


    /* ============================================================
       10. RENDERING
    ============================================================ */

    const PHASE_LABELS = {

        ready: "Spremno",
        running: "U toku",
        paused: "Pauzirano",
        finished: "Završeno"
    };

    function renderControls() {

        const phase = state.phase;

        const locked =
            starting ||
            loggingOut ||
            phase !== "ready";

        setText(
            el.sessionBadge,
            PHASE_LABELS[phase]
        );

        el.sessionBadge.dataset.phase = phase;

        el.simBadge.hidden =
            state.mode !== "sim";

        el.marathonSelect.disabled =

            locked ||
            state.marathons.length === 0;

        el.modeFieldset.disabled = locked;

        el.simOptions.hidden =
            state.mode !== "sim";

        const startLabels = {

            ready:

                state.mode === "sim"

                    ? "Pokreni simulaciju"

                    : "Pokreni praćenje",

            running: "Pauziraj",

            paused: "Nastavi",

            finished: "Završeno"
        };

        setText(
            el.startButton,
            startLabels[phase]
        );

        el.startButton.dataset.phase = phase;

        el.startButton.disabled =

            starting ||

            loggingOut ||

            state.saving ||

            phase === "finished" ||

            (
                phase === "ready" &&
                state.mode === "gps" &&
                !canTrackLocation()
            );

        el.finishButton.disabled =

            starting ||

            loggingOut ||

            (
                phase !== "running" &&
                phase !== "paused"
            );
    }

    function renderGpsLine() {

        let message;
        let tone = "neutral";

        if (state.mode === "sim") {

            if (state.phase === "running") {

                message = state.simEnded

                    ? "Simulacija je stigla do kraja trase. Klikni „Završi maraton”."

                    : `SIMULACIJA · testni podaci, vreme ubrzano ${state.simRate}×.`;

                tone = "sim";

            } else {

                message =
                    "Simulacija ne koristi tvoju lokaciju.";
            }

        } else if (state.phase !== "running") {

            message = state.phase === "paused"

                ? "GPS je pauziran."

                : "GPS nije aktivan.";

        } else {

            const accuracy =

                Number.isFinite(state.lastAccuracy)

                    ? Math.round(state.lastAccuracy)

                    : null;

            switch (tracker.signal) {

                case "acquiring":

                    message =
                        "Traženje GPS signala…";

                    break;

                case "ok":

                    message =
                        `GPS povezan · preciznost ±${accuracy ?? "?"} m`;

                    tone = "ok";

                    break;

                case "weak":

                    message =
                        `Slab GPS signal${accuracy !== null ? ` (±${accuracy} m)` : ""}. Čeka se preciznije očitavanje.`;

                    tone = "warn";

                    break;

                case "unavailable":

                    message =
                        "Lokacija trenutno nije dostupna. Pokušavam ponovo…";

                    tone = "warn";

                    break;

                case "lost":

                    message =
                        "GPS signal je izgubljen. Vreme teče, a distanca se nastavlja kada se signal vrati.";

                    tone = "warn";

                    break;

                default:

                    message =
                        "GPS nije aktivan.";
            }

            if (

                state.route &&

                state.routeAlongM !== null &&

                !state.onRoute &&

                tone === "ok"

            ) {

                message += " · van trase";

                tone = "warn";
            }
        }

        setText(el.gpsLine, message);

        el.gpsLine.dataset.tone = tone;
    }

    function renderSplits() {

        const complete = state.splits.filter(

            r => r.end_distance_m -
                r.start_distance_m === 1000
        );

        const rows =

            state.phase === "finished"

                ? state.splits

                : complete;

        const bad =
            state.splitsUnreliable;

        const meters = Math.max(

            0,

            Math.min(

                1000,

                state.coveredM -
                complete.length * 1000
            )
        );

        const ms = Math.max(

            0,

            activeMs() -

            complete.reduce(
                (n, r) => n + r.duration_ms,
                0
            )
        );

        setText(
            $("m-gps-distance"),
            `${formatKm(state.coveredM)} km`
        );

        setText(
            $("m-split-count"),
            bad ? "—" : complete.length
        );

        setText(
            $("marathon-current-split"),

            bad

                ? "Statistika nedostupna"

                : `Kilometar ${complete.length + 1}`
        );

        setText(
            $("marathon-current-split-distance"),

            bad

                ? "—"

                : `${Math.floor(meters)} / 1000 m`
        );

        $("marathon-split-progress").value =
            bad ? 0 : meters;

        setText(
            $("marathon-current-split-time"),
            bad ? "—" : formatClock(ms / 1000)
        );

        setText(
            $("marathon-current-split-speed"),

            bad

                ? "—"

                : `${formatSpeed(Runs.averageSpeedKmh(meters, ms))} km/h`
        );

        setText(
            $("marathon-splits-status"),

            bad

                ? "Nepouzdani podaci"

                : state.phase === "finished"

                    ? "Završeno"

                    : state.phase === "ready"

                        ? "Čeka početak"

                        : "Praćenje"
        );

        $("marathon-splits-warning").hidden =
            !bad;

        setText(
            $("marathon-splits-warning"),

            bad

                ? "Segmenti nisu pouzdani zbog prekida signala ili oporavka sesije. Osnovni rezultat ostaje dostupan."

                : ""
        );

        $("marathon-splits-wrapper").hidden =
            !rows.length || bad;

        $("marathon-splits-empty").hidden =
            !!rows.length || bad;

        const body =
            $("marathon-splits-body");

        body.replaceChildren();

        for (const r of rows) {

            const d =
                r.end_distance_m -
                r.start_distance_m;

            const tr =
                document.createElement("tr");

            const values = [

                r.split_index,

                `${d} m`,

                formatClock(r.duration_ms / 1000),

                `${formatSpeed(Runs.averageSpeedKmh(d, r.duration_ms))} km/h`,

                formatPace(
                    Runs.averagePaceSec(d, r.duration_ms)
                )
            ];

            for (const v of values) {

                const td =
                    document.createElement("td");

                td.textContent = v;

                tr.append(td);
            }

            body.append(tr);
        }
    }

    function render() {

        const m = computeMetrics();

        const percent =
            Math.min(100, m.progressM / m.target * 100);

        setText(
            el.distance,
            formatKm(m.progressM)
        );

        setText(
            el.progressSource,

            m.progressSource === "route"

                ? "Napredak po trasi"

                : "Napredak po GPS distanci"
        );

        el.progressFill.style.width =
            `${percent}%`;

        el.progressBar.setAttribute(
            "aria-valuenow",
            String(Math.floor(percent))
        );

        setText(
            el.percent,
            `${formatNumber(Math.floor(percent * 10) / 10, 1)}% trase`
        );

        setText(
            el.remaining,
            `Preostalo: ${formatKm(m.remainingM)} km`
        );

        setText(
            el.elapsed,
            formatClock(m.elapsedSeconds)
        );

        setText(
            el.currentPace,
            formatPace(m.currentPace)
        );

        setText(
            el.currentSpeed,
            `Brzina: ${formatSpeed(m.currentSpeedKmh)} km/h`
        );

        setText(
            el.averagePace,
            formatPace(m.averagePace)
        );

        setText(
            el.averageSpeed,
            `Prosečna brzina: ${formatSpeed(m.averageSpeedKmh)} km/h`
        );

        setText(
            el.estimate,

            m.estimate === null

                ? "—"

                : formatClock(m.estimate)
        );

        if (state.stations.length === 0) {

            setText(el.water, "—");

            setText(
                el.waterName,
                "Nema podataka o stanicama"
            );

        } else if (!m.nextStation) {

            setText(el.water, "—");

            setText(
                el.waterName,
                "Sve stanice su prođene"
            );

        } else {

            setText(
                el.water,
                `${formatKm(m.nextStationDistanceM)} km`
            );

            setText(
                el.waterName,
                m.nextStation.name
            );
        }

        renderSplits();

        updateStationStatuses(
            m.progressM,
            m.nextStation
        );

        renderControls();

        lastMetrics =
            buildAiMetrics(m);

        document.dispatchEvent(

            new CustomEvent(
                "bmainquest:marathon-metrics",
                {
                    detail: lastMetrics
                }
            )
        );
    }

    function startTicking() {

        if (tickTimer !== null)
            return;

        tickTimer = window.setInterval(() => {

            if (
                Date.now() - lastPrivacyCheck >= 15000
            ) {

                void refreshPrivacy();
            }

            if (

                state.mode === "gps"

                && !state.awaitingFix

                && state.lastFixRealTime !== null

                && performance.now() -
                    state.lastFixRealTime > 20000

            ) {

                invalidateSplits();
            }

            if (
                activeMs() >= Runs.MAX_DURATION_SEC * 1000
            ) {

                finishSession();

                return;
            }

            render();

            renderGpsLine();

            persistSession(false);

        }, 1000);
    }

    function stopTicking() {

        if (tickTimer !== null)
            window.clearInterval(tickTimer);

        tickTimer = null;
    }


    /* ============================================================
       11. SESSION CONTROLS
    ============================================================ */

    function resetSessionData() {

        state.startedAtIso = null;
        state.runId = null;
        state.awaitingFix = false;
        state.simPositionM = null;

        state.splitsUnreliable = false;
        state.splits = [];

        splitMeter.reset();

        state.accumulatedMs = 0;
        state.resumedAt = null;

        state.coveredM = 0;
        state.speedMps = null;
        state.lastFixRealTime = null;
        state.lastAccuracy = null;

        state.routeAlongM = null;
        state.coveredAtLock = 0;
        state.needsRelock = true;
        state.onRoute = false;

        state.points = [];
        state.lastPointTimestamp = null;
        state.pointLimitReached = false;

        state.restored = false;
        state.simEnded = false;

        state.saved = false;
        state.saving = false;
        state.savedSessionId = null;

        meter.reset();

        if (mapView) {

            mapView.clearTrack();

            mapView.clearRunner();

            mapView.setCompleted(
                state.route,
                0
            );

            mapView.showOverview();
        }
    }

    function startSession() {

        if (state.mode === "gps") {

            if (!canTrackLocation()) {

                renderPrivacyNotice();

                return;
            }

            if (!window.BMQGps.isSupported()) {

                setText(
                    el.gpsLine,
                    "Ovaj pregledač ne podržava GPS ili stranica nije otvorena preko HTTPS veze."
                );

                el.gpsLine.dataset.tone = "error";

                return;
            }
        }

        el.restoreBanner.hidden = true;

        clearPersistedSession();

        resetSessionData();

        state.runId = Runs.createRunId();

        state.startedAtIso =
            new Date().toISOString();

        state.clockRate =
            state.mode === "sim"
                ? state.simRate
                : 1;

        state.phase = "running";

        state.resumedAt = null;

        el.summarySection.hidden = true;

        beginTracking();

        startTicking();

        syncWakeLock();

        render();

        persistSession(true);
    }

    function pauseSession() {

        if (state.phase !== "running")
            return;

        freezeClock();

        state.phase = "paused";

        endTracking();

        stopTicking();

        syncWakeLock();

        render();

        persistSession(true);
    }

    function resumeSession() {

        if (state.phase !== "paused")
            return;

        if (

            state.mode === "gps"

            && !canTrackLocation()

        ) {

            renderPrivacyNotice();

            return;
        }

        state.clockRate =
            state.mode === "sim"
                ? state.simRate
                : 1;

        state.phase = "running";

        state.resumedAt = null;

        beginTracking();

        startTicking();

        syncWakeLock();

        render();

        persistSession(true);
    }

    function finishSession() {

        if (

            state.phase !== "running"

            && state.phase !== "paused"

        ) return;

        if (state.phase === "running")
            freezeClock();

        state.accumulatedMs = Math.min(

            state.accumulatedMs,

            Runs.MAX_DURATION_SEC * 1000
        );

        state.phase = "finished";

        if (!state.splitsUnreliable) {

            state.splits =
                splitMeter.finish(
                    state.coveredM,
                    activeMs()
                );
        }

        endTracking();

        stopTicking();

        syncWakeLock();

        render();

        persistSession(true);

        renderSummary();

        el.summarySection.scrollIntoView({

            behavior: "smooth",

            block: "start"
        });
    }

    function newSession() {

        if (
            state.saving ||
            starting ||
            loggingOut
        ) return;

        if (

            state.phase === "finished"

            && !state.saved

        ) {

            const confirmed = window.confirm(
                "Rezultat nije sačuvan. Da li sigurno želiš da ga odbaciš?"
            );

            if (!confirmed)
                return;
        }

        clearPersistedSession();

        resetSessionData();

        state.phase = "ready";

        el.summarySection.hidden = true;

        showSummaryFeedback("");

        render();

        renderGpsLine();
    }

    el.startButton.addEventListener("click", async () => {

        if (

            !state.user ||

            starting ||

            loggingOut ||

            state.saving

        ) return;

        if (state.phase === "running") {

            pauseSession();

            return;
        }

        starting = true;

        renderControls();

        try {

            await refreshPrivacy();

            if (state.phase === "ready") {

                startSession();

            } else if (state.phase === "paused") {

                resumeSession();
            }

        } catch {

            setText(
                el.gpsLine,
                "Pokretanje nije uspelo. Proveri HTTPS ili localhost."
            );

            el.gpsLine.dataset.tone = "error";

        } finally {

            starting = false;

            renderControls();
        }
    });

    el.finishButton.addEventListener("click", () => {

        const confirmed = window.confirm(
            "Završiti maratonski režim? Praćenje će se zaustaviti."
        );

        if (confirmed)
            finishSession();
    });

    el.newButton.addEventListener(
        "click",
        newSession
    );

    el.modeFieldset.addEventListener("change", event => {

        if (state.phase !== "ready")
            return;

        if (event.target.name === "tracking-mode") {

            state.mode =

                event.target.value === "sim"

                    ? "sim"

                    : "gps";
        }

        if (event.target === el.simRate) {

            const rate =
                Number(el.simRate.value);

            state.simRate =

                [1, 10, 30].includes(rate)

                    ? rate

                    : 10;
        }

        renderMapNote();

        renderGpsLine();

        render();
    });

    el.recenterButton.addEventListener("click", () => {

        if (mapView)
            mapView.recenter();
    });

    function renderSummary() {

        const m = computeMetrics();

        const rows = [

            [
                "Trka",

                state.marathon
                    ? state.marathon.name
                    : "Bez izabrane trke"
            ],

            [
                "Režim",

                state.mode === "sim"
                    ? "Simulacija (testni podaci)"
                    : "GPS uređaja"
            ],

            [
                "Pređena distanca (GPS)",

                `${formatKm(state.coveredM)} km`
            ],

            [
                "Napredak",

                `${formatNumber(Math.floor(m.progressM / m.target * 1000) / 10, 1)}% od ${formatKm(m.target, 3)} km`
            ],

            [
                "Aktivno vreme",

                formatClock(m.elapsedSeconds)
            ],

            [
                "Prosečan tempo",

                formatPace(m.averagePace)
            ],

            [
                "Prosečna brzina",

                `${formatSpeed(m.averageSpeedKmh)} km/h`
            ]
        ];

        if (state.mode === "gps") {

            rows.push([

                "GPS ruta",

                canStoreGpsHistory()

                    ? `${state.points.length} tačaka${state.restored ? " (bez dela pre prekida)" : ""}`

                    : "Ne čuva se (isključeno na profilu)"
            ]);
        }

        el.summaryList.replaceChildren();

        for (const [label, value] of rows) {

            const row =
                document.createElement("div");

            const dt =
                document.createElement("dt");

            const dd =
                document.createElement("dd");

            row.className = "detail-row";

            dt.textContent = label;

            dd.textContent = value;

            row.append(dt, dd);

            el.summaryList.append(row);
        }

        el.summarySection.hidden = false;

        renderSaveState();
    }

    function renderSaveState() {

        el.historyLink.hidden =
            !state.saved;

        el.newButton.disabled =
            state.saving || loggingOut;

        if (state.saved) {

            el.saveButton.disabled = true;

            setText(
                el.saveButton,
                "Sačuvano"
            );

            setText(
                el.summaryBadge,
                "Sačuvano"
            );

            el.summaryBadge.classList.add(
                "is-ready"
            );

            setText(
                el.newButton,
                "Nova sesija"
            );

            return;
        }

        el.summaryBadge.classList.remove(
            "is-ready"
        );

        setText(
            el.summaryBadge,
            "Završeno"
        );

        setText(
            el.newButton,
            "Odbaci rezultat"
        );

        setText(
            el.saveButton,

            state.saving

                ? "Čuvanje…"

                : "Sačuvaj maraton"
        );

        const tooShort =

            Math.floor(state.coveredM) < 1

            || Math.floor(activeMs() / 1000) < 1;

        el.saveButton.disabled =

            state.saving

            || !canSaveTraining()

            || tooShort;

        if (!canSaveTraining()) {

            showSummaryFeedback(
                "Čuvanje nije moguće: na profilu je isključeno prikupljanje podataka o treningu.",
                "error"
            );

        } else if (tooShort) {

            showSummaryFeedback(
                "Zabeležena distanca je nula, pa ova sesija ne može da se sačuva.",
                "error"
            );
        }
    }


    /* ============================================================
       12. SAVING TO SUPABASE
    ============================================================ */

    async function saveSession() {

        if (

            state.phase !== "finished" ||

            state.saved ||

            state.saving ||

            loggingOut

        ) return;

        state.saving = true;

        persistSession(true);

        showSummaryFeedback("");

        renderSaveState();

        try {

            await refreshPrivacy();

            if (!canSaveTraining()) {

                throw new Error(
                    "TRAINING_CONSENT_REQUIRED"
                );
            }

            const result = await Runs.saveRun(
                db,
                {

                    runId:
                        state.runId,

                    userId:
                        state.user.id,

                    trainingType:
                        "marathon",

                    source:

                        state.mode === "sim"

                            ? "demo"

                            : "gps",

                    startedAt:
                        state.startedAtIso,

                    distanceM:
                        state.coveredM,

                    durationMs:
                        activeMs(),

                    splits:

                        state.splitsUnreliable

                            ? []

                            : state.splits,

                    gpsPoints:
                        state.points,

                    notes:

                        state.marathon

                            ? `Maratonski režim: ${state.marathon.name}`

                            : null
                }
            );

            state.saved = true;

            state.savedSessionId =
                result.session_id;

            el.historyLink.href =
                `training.html?session=${encodeURIComponent(result.session_id)}`;

            clearPersistedSession();

            state.points = [];

            showSummaryFeedback(

                result.already_saved

                    ? "Rezultat je već sačuvan."

                    : "Maraton je sačuvan u istoriji treninga." +

                        (
                            result.gpsHistoryOmitted

                                ? " GPS istorija nije sačuvana zbog privatnosti."

                                : ""
                        ),

                "success"
            );

        } catch (error) {

            showSummaryFeedback(

                error?.message === "TRAINING_CONSENT_REQUIRED"

                    ? "Čuvanje treninga nije dozvoljeno na profilu."

                    : "Maraton nije sačuvan. Pokušaj ponovo; identifikator sesije ostaje isti.",

                "error"
            );

        } finally {

            state.saving = false;

            renderSaveState();
        }
    }

    el.saveButton.addEventListener(
        "click",
        saveSession
    );


    /* ============================================================
       13. INTERRUPTED SESSION RECOVERY
       No precise GPS coordinates in localStorage.
    ============================================================ */

    function storageKey() {

        return state.user

            ? STORAGE_PREFIX + state.user.id

            : null;
    }

    function persistSession(force) {

        const key = storageKey();

        if (

            !key ||

            state.phase === "ready" ||

            state.saved ||

            !canSaveTraining() ||

            !state.runId

        ) return;

        const now = Date.now();

        if (

            !force

            && now - lastPersistAt < STORAGE_INTERVAL_MS

        ) return;

        lastPersistAt = now;

        try {

            localStorage.setItem(

                key,

                JSON.stringify({

                    version: 2,

                    runId:
                        state.runId,

                    savedAt:
                        now,

                    phase:
                        state.phase,

                    mode:
                        state.mode,

                    simRate:
                        state.simRate,

                    marathonId:

                        state.marathon

                            ? state.marathon.id

                            : null,

                    startedAtIso:
                        state.startedAtIso,

                    activeMs:
                        activeMs(),

                    coveredM:
                        state.coveredM,

                    routeAlongM:
                        state.routeAlongM
                })
            );

        } catch {

            // Recovery unavailable if storage is disabled.
        }
    }

    function clearPersistedSession() {

        const key = storageKey();

        if (!key)
            return;

        try {

            localStorage.removeItem(key);

        } catch {

            // Ignore storage error.
        }
    }

    function readPersistedSession() {

        const key = storageKey();

        if (!key || !canSaveTraining()) {

            clearPersistedSession();

            return null;
        }

        try {

            const saved = JSON.parse(
                localStorage.getItem(key) || "null"
            );

            const valid =

                saved

                && [1, 2].includes(saved.version)

                && (

                    saved.version === 1

                    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
                        .test(saved.runId ?? "")
                )

                && typeof saved.startedAtIso === "string"

                && Number.isFinite(
                    Date.parse(saved.startedAtIso)
                )

                && [
                    "running",
                    "paused",
                    "finished"
                ].includes(saved.phase)

                && [
                    "gps",
                    "sim"
                ].includes(saved.mode)

                && Number.isFinite(saved.savedAt)

                && saved.savedAt <= Date.now()

                && Date.now() -
                    saved.savedAt < STORAGE_MAX_AGE_MS

                && Number.isFinite(saved.activeMs)

                && saved.activeMs >= 0

                && Number.isFinite(saved.coveredM)

                && saved.coveredM >= 0

                && saved.coveredM <= Runs.MAX_DISTANCE_M

                && saved.activeMs <=
                    Runs.MAX_DURATION_SEC * 1000;

            if (!valid) {

                localStorage.removeItem(key);

                return null;
            }

            return saved;

        } catch {

            return null;
        }
    }

    function offerRestore() {

        const saved =
            readPersistedSession();

        if (!saved)
            return;

        const modeText =

            saved.mode === "sim"

                ? "simulacija"

                : "GPS";

        setText(

            el.restoreDesc,

            `${formatKm(saved.coveredM)} km za ${formatClock(saved.activeMs / 1000)} (${modeText}). Možeš da je nastaviš ili odbaciš.`
        );

        el.restoreBanner.hidden = false;

        el.restoreContinue.onclick = async () => {

            el.restoreBanner.hidden = true;

            await restoreSession(saved);
        };

        el.restoreDiscard.onclick = () => {

            el.restoreBanner.hidden = true;

            clearPersistedSession();
        };
    }

    async function restoreSession(saved) {

        if (

            state.phase !== "ready" ||

            starting ||

            loggingOut

        ) return;

        await refreshPrivacy();

        if (

            !canSaveTraining() ||

            state.phase !== "ready"

        ) return;

        if (

            (saved.marathonId ?? null)

            !==

            (state.marathon?.id ?? null)

        ) {

            await selectMarathon(
                saved.marathonId ?? ""
            );
        }

        if (

            state.phase !== "ready" ||

            !canSaveTraining()

        ) return;

        resetSessionData();

        state.mode =
            saved.mode;

        state.simRate =

            [1, 10, 30].includes(saved.simRate)

                ? saved.simRate

                : 10;

        state.startedAtIso =

            typeof saved.startedAtIso === "string"

                ? saved.startedAtIso

                : null;

        state.accumulatedMs =
            saved.activeMs;

        state.coveredM =
            saved.coveredM;

        state.coveredAtLock =
            saved.coveredM;

        state.routeAlongM =

            state.route &&
            Number.isFinite(saved.routeAlongM)

                ? Math.min(

                    Math.max(saved.routeAlongM, 0),

                    state.route.lengthM
                )

                : null;

        state.runId =

            saved.version === 2

                ? saved.runId

                : Runs.createRunId();

        invalidateSplits();

        state.restored = true;

        state.phase =

            saved.phase === "finished"

                ? "finished"

                : "paused";

        const modeInput =
            el.modeFieldset.querySelector(
                `input[value="${state.mode}"]`
            );

        if (modeInput)
            modeInput.checked = true;

        el.simRate.value =
            String(state.simRate);

        if (

            mapView &&

            state.route &&

            state.routeAlongM !== null

        ) {

            mapView.setCompleted(
                state.route,
                state.routeAlongM
            );
        }

        renderMapNote();

        renderGpsLine();

        render();

        if (state.phase === "finished")
            renderSummary();

        persistSession(true);
    }


    /* ============================================================
       14. SCREEN WAKE LOCK
    ============================================================ */

    let wakeLock = null;
    let wakeRequest = null;

    async function syncWakeLock() {

        const wanted =

            state.phase === "running"

            && document.visibilityState === "visible";

        if (!wanted) {

            const lock = wakeLock;

            wakeLock = null;

            if (lock)
                await lock.release().catch(() => {});

            return;
        }

        if (!("wakeLock" in navigator)) {

            setText(
                el.wakeLine,
                "Ovaj pregledač ne može da drži ekran uključenim. Isključi automatsko zaključavanje ekrana tokom trke."
            );

            return;
        }

        if (

            (wakeLock && !wakeLock.released)

            || wakeRequest

        ) return;

        try {

            wakeRequest =
                navigator.wakeLock.request("screen");

            const lock =
                await wakeRequest;

            if (

                state.phase !== "running"

                || document.visibilityState !== "visible"

            ) {

                await lock.release().catch(() => {});

                return;
            }

            wakeLock = lock;

            setText(
                el.wakeLine,
                "Ekran ostaje uključen dok traje praćenje."
            );

        } catch {

            setText(
                el.wakeLine,
                "Ekran nije moguće zadržati uključenim. Isključi automatsko zaključavanje ekrana tokom trke."
            );

        } finally {

            wakeRequest = null;
        }
    }

    document.addEventListener("visibilitychange", () => {

        syncWakeLock();

        if (document.visibilityState === "visible") {

            void refreshPrivacy();

            render();

            renderGpsLine();

        } else {

            persistSession(true);
        }
    });

    window.addEventListener("pagehide", () => {

        persistSession(true);
    });

    let allowUnload = false;

    window.addEventListener("beforeunload", event => {

        if (allowUnload)
            return;

        const unsaved =

            state.phase === "running"

            || state.phase === "paused"

            || (

                state.phase === "finished"

                && !state.saved
            );

        if (unsaved) {

            persistSession(true);

            event.preventDefault();

            event.returnValue = "";
        }
    });


    /* ============================================================
       15. INITIALIZATION AND LOGOUT
    ============================================================ */

    async function safeQuery(promise, fallbackValue) {

        try {

            const { data, error } =
                await promise;

            return error

                ? fallbackValue

                : data ?? fallbackValue;

        } catch {

            return fallbackValue;
        }
    }

    function initMap() {

        try {

            mapView = window.BMQMap.createMap(
                el.map,
                {

                    tilesEnabled: false,

                    onFollowChange: following => {

                        el.recenterButton.hidden =
                            following;
                    },

                    onTileProblem: () => {

                        setText(
                            el.mapNote,
                            "Pločice mape se ne učitavaju. Trasa i tvoja putanja su i dalje prikazane."
                        );

                        el.mapNote.hidden = false;
                    }
                }
            );

        } catch {

            mapView = null;
        }

        const toggle =
            $("marathon-map-tiles-enabled");

        toggle.checked = false;

        toggle.disabled = !mapView;

        toggle.addEventListener("change", () => {

            mapView?.setTilesEnabled(
                toggle.checked
            );
        });

        if (!mapView) {

            el.map.hidden = true;

            el.mapLegend.hidden = true;
        }
    }

    function syncModeFromForm() {

        const checked =
            el.modeFieldset.querySelector(
                'input[name="tracking-mode"]:checked'
            );

        const rate =
            Number(el.simRate.value);

        state.mode =

            checked && checked.value === "sim"

                ? "sim"

                : "gps";

        state.simRate =

            [1, 10, 30].includes(rate)

                ? rate

                : 10;
    }

    async function initMarathonPage() {

        if (typeof db === "undefined" || !db) {

            location.replace("index.html");

            return;
        }

        try {

            const {

                data: authData,

                error: authError

            } = await db.auth.getUser();

            if (

                authError ||

                !authData?.user ||

                authData.user.is_anonymous === true

            ) {

                location.replace("index.html");

                return;
            }

            state.user = authData.user;

            setText(

                el.accountEmail,

                state.user.email

                    ? `Prijavljen kao ${state.user.email}`

                    : "Prijavljen korisnik"
            );

            const [privacy, marathons] =
                await Promise.all([

                    safeQuery(

                        db

                            .from("privacy_preferences")

                            .select(
                                "training_data_collection, location_tracking, gps_history_collection, ai_personalization"
                            )

                            .eq(
                                "user_id",
                                state.user.id
                            )

                            .maybeSingle(),

                        null
                    ),

                    safeQuery(

                        db

                            .from("marathons")

                            .select(
                                "id, name, event_date, distance_m, route_geojson, description"
                            )

                            .eq(
                                "is_published",
                                true
                            )

                            .order(
                                "event_date",
                                {
                                    ascending: true
                                }
                            ),

                        []
                    )
                ]);

            state.privacy =
                privacy;

            lastPrivacyCheck =
                Date.now();

            state.marathons =
                Array.isArray(marathons)
                    ? marathons
                    : [];

            showPageStatus("");

            el.content.hidden = false;

            syncModeFromForm();

            initMap();

            populateMarathonSelect();

            renderPrivacyNotice();

            const initial =
                pickDefaultMarathon(state.marathons);

            await selectMarathon(
                initial ? initial.id : ""
            );

            if (mapView) {

                window.setTimeout(
                    () => mapView.invalidate(),
                    50
                );
            }

            renderGpsLine();

            offerRestore();

            db.auth.onAuthStateChange(
                (event, session) => {

                    if (

                        event === "SIGNED_OUT"

                        || (

                            session?.user

                            && session.user.id !== state.user.id
                        )

                    ) {

                        allowUnload = true;

                        state.phase = "ready";

                        endTracking();

                        stopTicking();

                        void syncWakeLock();

                        state.points = [];

                        location.replace("index.html");
                    }
                }
            );

        } catch {

            showPageStatus(
                "Nije moguće učitati stranicu maratona. Osveži stranicu.",
                "error"
            );
        }
    }

    el.logout.addEventListener("click", async () => {

        if (
            state.saving ||
            starting ||
            loggingOut
        ) return;

        if (

            state.phase === "running"

            || state.phase === "paused"

        ) {

            const confirmed = window.confirm(
                "Praćenje je u toku. Odjavom se zaustavlja. Nastaviti?"
            );

            if (!confirmed)
                return;

            pauseSession();
        }

        loggingOut = true;

        el.logout.disabled = true;

        renderControls();

        try {

            const { error } =
                await db.auth.signOut();

            if (error)
                throw error;

            allowUnload = true;

            location.replace("index.html");

        } catch {

            showPageStatus(
                "Odjava nije uspela.",
                "error"
            );

            loggingOut = false;

            el.logout.disabled = false;

            renderControls();
        }
    });


    /* ============================================================
       16. PUBLIC API FOR THE AI COACH MODULE
    ============================================================ */

    window.BMainQuestMarathon = Object.freeze({

        getContext() {

            return Object.freeze({

                userId:
                    state.user?.id ?? null,

                marathonId:
                    state.marathon?.id ?? null,

                targetDistanceM:
                    targetDistanceM(),

                phase:
                    state.phase,

                mode:
                    state.mode,

                busy:

                    starting ||

                    loggingOut ||

                    state.saving,

                personalizationAllowed:

                    canSaveTraining()

                    && state.privacy?.ai_personalization === true
            });
        },

        getMetrics() {

            return lastMetrics;
        },

        showCoachMessage(text) {

            const message =

                typeof text === "string"

                    ? text.trim().slice(0, 1000)

                    : "";

            if (!message)
                return;

            setText(
                el.coachMessage,
                message
            );

            setText(
                el.coachBadge,
                "Aktivno"
            );

            el.coachBadge.classList.add(
                "is-ready"
            );
        },

        clearCoachMessage() {

            setText(
                el.coachMessage,
                DEFAULT_COACH_TEXT
            );

            setText(
                el.coachBadge,
                "Na čekanju"
            );

            el.coachBadge.classList.remove(
                "is-ready"
            );
        }
    });


    /* ============================================================
       17. START APPLICATION
    ============================================================ */

    initMarathonPage();

})();
