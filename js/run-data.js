/* BMainQuest | Shared run data | js/run-data.js */

(function () {
    "use strict";

    const MAX_DISTANCE_M = 300000;
    const MAX_DURATION_SEC = 604800;
    const MAX_GPS_POINTS = 10000;
    const SPLIT_M = 1000;

    const TYPES = new Set([
        "easy_run",
        "long_run",
        "interval",
        "tempo_run",
        "recovery_run",
        "marathon",
        "free_run"
    ]);

    const SOURCES = new Set([
        "gps",
        "manual",
        "demo"
    ]);

    const UUID =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


    // ========================================================
    // 1. GENERAL HELPERS
    // ========================================================

    function fail(code) {
        throw new Error(code);
    }


    function createRunId() {

        if (typeof window.crypto?.randomUUID !== "function") {

            fail("SECURE_CONTEXT_REQUIRED");

        }

        return window.crypto.randomUUID();

    }


    function averageSpeedKmh(distanceM, durationMs) {

        return Number.isFinite(distanceM)
            && distanceM > 0
            && Number.isFinite(durationMs)
            && durationMs > 0

            ? distanceM * 3600 / durationMs

            : null;

    }


    function averagePaceSec(distanceM, durationMs) {

        return Number.isFinite(distanceM)
            && distanceM > 0
            && Number.isFinite(durationMs)
            && durationMs > 0

            ? durationMs / distanceM

            : null;

    }


    // ========================================================
    // 2. SPLIT METER
    //
    // Input:
    // - cumulative distance in meters
    // - cumulative active time in milliseconds
    //
    // Pauses are excluded by the page's clock.
    // An unreliable run has no splits.
    // ========================================================

    function createSplitMeter() {

        let distance = 0;
        let time = 0;

        let crossings = [];

        let reliable = true;


        function reset() {

            distance = 0;
            time = 0;

            crossings = [];

            reliable = true;

        }


        function invalidate() {

            reliable = false;

        }


        function update(distanceM, activeMs) {

            if (!reliable)
                return false;


            if (

                !Number.isFinite(distanceM)

                || distanceM < distance

                || distanceM > MAX_DISTANCE_M

                || !Number.isFinite(activeMs)

                || activeMs < time

                || activeMs > MAX_DURATION_SEC * 1000

                || (
                    distanceM > distance
                    && activeMs === time
                )

            ) {

                invalidate();

                return false;

            }


            // Interpolate the time at which the runner
            // crossed each 1000-meter boundary.

            while (
                (crossings.length + 1) * SPLIT_M
                <= distanceM
            ) {

                const boundary =
                    (crossings.length + 1) * SPLIT_M;


                const fraction =
                    (boundary - distance)
                    / (distanceM - distance);


                const crossing = Math.round(

                    time
                    + fraction * (activeMs - time)

                );


                const previous =
                    crossings[crossings.length - 1] ?? 0;


                if (crossing <= previous) {

                    invalidate();

                    return false;

                }


                crossings.push(crossing);

            }


            distance = distanceM;

            time = activeMs;

            return true;

        }


        function finish(distanceM, activeMs) {

            // The last input is from the stopped session,
            // not a new GPS fix.

            if (
                distanceM !== distance
                || !update(distanceM, activeMs)
            ) {

                return [];

            }


            const totalM = Math.floor(distanceM);

            const totalMs = Math.round(activeMs);


            if (totalM < 1 || totalMs < 1)
                return [];


            const count =
                Math.ceil(totalM / SPLIT_M);


            const rows = [];

            let previous = 0;


            for (let i = 1; i <= count; i++) {

                // The final row includes the remaining
                // active time, even if stationary.

                const endTime = i === count

                    ? totalMs

                    : crossings[i - 1];


                if (
                    !Number.isInteger(endTime)
                    || endTime <= previous
                ) {

                    return [];

                }


                rows.push({

                    split_index: i,

                    start_distance_m:
                        (i - 1) * SPLIT_M,

                    end_distance_m:
                        Math.min(i * SPLIT_M, totalM),

                    duration_ms:
                        endTime - previous

                });


                previous = endTime;

            }

            return rows;

        }


        return {

            reset,

            update,

            finish,

            invalidate,

            get reliable() {

                return reliable;

            }

        };

    }


    // ========================================================
    // 3. SPLIT VALIDATION
    // ========================================================

    function validateSplits(
        splits,
        distanceM,
        durationSec
    ) {

        if (!Array.isArray(splits)) {

            fail("INVALID_SPLITS_FORMAT");

        }


        if (!splits.length)
            return [];


        if (
            splits.length
            !== Math.ceil(distanceM / SPLIT_M)
        ) {

            fail("INVALID_SPLIT_COUNT");

        }


        let totalMs = 0;


        const rows = splits.map((s, index) => {

            const i = index + 1;


            if (

                !s

                || s.split_index !== i

                || s.start_distance_m
                    !== (i - 1) * SPLIT_M

                || s.end_distance_m
                    !== Math.min(
                        i * SPLIT_M,
                        distanceM
                    )

                || !Number.isSafeInteger(s.duration_ms)

                || s.duration_ms < 1

                || s.duration_ms
                    > MAX_DURATION_SEC * 1000

            ) {

                fail("INVALID_SPLIT_DATA");

            }


            totalMs += s.duration_ms;


            return {

                split_index: i,

                start_distance_m: s.start_distance_m,

                end_distance_m: s.end_distance_m,

                duration_ms: s.duration_ms

            };

        });


        if (
            Math.abs(
                totalMs - durationSec * 1000
            ) > 1000
        ) {

            fail("SPLIT_DURATION_MISMATCH");

        }


        return rows;

    }


    // ========================================================
    // 4. GPS POINT VALIDATION
    //
    // Accept GPS fixes or database-shaped GPS points.
    // Never forward unnecessary fields.
    // ========================================================

    function prepareGpsPoints(points) {

        if (!Array.isArray(points)) {

            fail("INVALID_GPS_FORMAT");

        }


        const rows = [];

        let lastTime = -Infinity;


        for (const p of points) {

            if (!p || p.simulated === true) {

                fail("INVALID_GPS_POINT");

            }


            const latitude =
                p.latitude ?? p.lat;


            const longitude =
                p.longitude ?? p.lng;


            const accuracy =
                p.accuracy_m ?? p.accuracy ?? null;


            const rawTime =
                p.recorded_at ?? p.timestamp;


            const time =
                typeof rawTime === "number"

                    ? rawTime

                    : typeof rawTime === "string"

                        ? Date.parse(rawTime)

                        : NaN;


            if (

                !Number.isFinite(latitude)

                || Math.abs(latitude) > 90

                || !Number.isFinite(longitude)

                || Math.abs(longitude) > 180

                || (
                    accuracy !== null
                    && (
                        !Number.isFinite(accuracy)

                        || accuracy < 0

                        || accuracy > 50
                    )
                )

                || !Number.isFinite(time)

                || time < lastTime

                || time < 0

                || time > Date.now() + 5000

            ) {

                fail("INVALID_GPS_POINT");

            }


            // Ignore duplicate timestamps.

            if (time === lastTime)
                continue;


            lastTime = time;


            rows.push({

                latitude,

                longitude,

                accuracy_m: accuracy,

                recorded_at:
                    new Date(time).toISOString()

            });

        }


        if (rows.length <= MAX_GPS_POINTS) {

            return rows;

        }


        // Reduce very large GPS histories.
        // Preserve the first and last points.
        // Do not reduce the split statistics.

        return Array.from(

            { length: MAX_GPS_POINTS },

            (_, i) => rows[

                Math.floor(

                    i * (rows.length - 1)

                    / (MAX_GPS_POINTS - 1)

                )

            ]

        );

    }


    // ========================================================
    // 5. PRIVACY PREFERENCES
    // ========================================================

    async function readPrivacy(client, userId) {

        const { data, error } = await client

            .from("privacy_preferences")

            .select(
                "training_data_collection," +
                "location_tracking," +
                "gps_history_collection," +
                "ai_personalization"
            )

            .eq("user_id", userId)

            .maybeSingle();


        if (error)
            throw error;


        return data ?? null;

    }


    // ========================================================
    // 6. SAVE TRAINING OR MARATHON
    // ========================================================

    async function saveRun(client, run) {

        // ----------------------------------------------------
        // Authentication
        // ----------------------------------------------------

        if (

            !client

            || !run

            || !UUID.test(run.runId ?? "")

            || !UUID.test(run.userId ?? "")

        ) {

            fail("INVALID_RUN_ID");

        }


        const {

            data: auth,

            error: authError

        } = await client.auth.getUser();


        if (authError)
            throw authError;


        if (

            !auth?.user

            || auth.user.id !== run.userId

            || auth.user.is_anonymous === true

        ) {

            fail("AUTH_REQUIRED");

        }


        // ----------------------------------------------------
        // Fresh privacy check
        // ----------------------------------------------------

        const privacy =
            await readPrivacy(client, run.userId);


        if (
            privacy?.training_data_collection !== true
        ) {

            fail("TRAINING_CONSENT_REQUIRED");

        }


        // ----------------------------------------------------
        // Validate session
        // ----------------------------------------------------

        if (

            !TYPES.has(run.trainingType)

            || !SOURCES.has(run.source)

        ) {

            fail("INVALID_RUN_TYPE");

        }


        if (

            !Number.isFinite(run.distanceM)

            || run.distanceM < 1

            || run.distanceM > MAX_DISTANCE_M

        ) {

            fail("INVALID_DISTANCE");

        }


        if (

            !Number.isFinite(run.durationMs)

            || run.durationMs < 1

            || run.durationMs
                > MAX_DURATION_SEC * 1000

        ) {

            fail("INVALID_DURATION");

        }


        const distanceM =
            Math.floor(run.distanceM);


        const durationSec = Math.max(

            1,

            Math.round(run.durationMs / 1000)

        );


        const started =
            typeof run.startedAt === "string"

                ? Date.parse(run.startedAt)

                : NaN;


        if (

            !Number.isFinite(started)

            || started > Date.now() + 300000

        ) {

            fail("INVALID_START_TIME");

        }


        // ----------------------------------------------------
        // Optional training data
        // ----------------------------------------------------

        const effort =
            run.perceivedEffort ?? null;


        const notes =
            run.notes ?? null;


        if (

            effort !== null

            && (

                !Number.isInteger(effort)

                || effort < 1

                || effort > 10

            )

        ) {

            fail("INVALID_EFFORT");

        }


        if (

            notes !== null

            && (

                typeof notes !== "string"

                || notes.length > 2000

            )

        ) {

            fail("INVALID_NOTES");

        }


        // ----------------------------------------------------
        // Split and GPS data
        // ----------------------------------------------------

        const rawSplits =
            run.splits ?? [];


        const rawPoints =
            run.gpsPoints ?? [];


        if (

            !Array.isArray(rawSplits)

            || !Array.isArray(rawPoints)

        ) {

            fail("INVALID_RUN_DATA");

        }


        if (

            run.source === "manual"

            && (

                rawSplits.length

                || rawPoints.length

            )

        ) {

            fail("INVALID_MANUAL_DATA");

        }


        const splits = validateSplits(

            rawSplits,

            distanceM,

            durationSec

        );


        const canStoreGps =

            run.source === "gps"

            && privacy.location_tracking === true

            && privacy.gps_history_collection === true;


        const points = canStoreGps

            ? prepareGpsPoints(rawPoints)

            : [];


        // ----------------------------------------------------
        // Atomic database save
        //
        // Keep the same runId on retry.
        // Never perform a second independent insert.
        // ----------------------------------------------------

        const { data, error } = await client.rpc(

            "save_run_v1",

            {

                p_run_id:
                    run.runId,

                p_training_type:
                    run.trainingType,

                p_started_at:
                    new Date(started).toISOString(),

                p_distance_m:
                    distanceM,

                p_duration_sec:
                    durationSec,

                p_source:
                    run.source,

                p_splits:
                    splits,

                p_gps_points:
                    points,

                p_perceived_effort:
                    effort,

                p_notes:
                    notes

            }

        );


        if (error)
            throw error;


        if (

            !data

            || !UUID.test(data.session_id ?? "")

            || typeof data.already_saved !== "boolean"

        ) {

            fail("INVALID_SAVE_RESPONSE");

        }


        return {

            ...data,

            gpsHistoryOmitted:

                rawPoints.length > 0
                && !canStoreGps,

            gpsHistoryThinned:

                points.length < rawPoints.length
                && canStoreGps

        };

    }


    // ========================================================
    // 7. PUBLIC API
    // ========================================================

    window.BMQRunData = Object.freeze({

        MAX_DISTANCE_M,

        MAX_DURATION_SEC,

        MAX_GPS_POINTS,

        createRunId,

        createSplitMeter,

        averageSpeedKmh,

        averagePaceSec,

        readPrivacy,

        saveRun

    });

})();