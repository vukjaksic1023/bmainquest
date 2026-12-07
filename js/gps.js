(function () {
    "use strict";

    const EARTH_RADIUS_M = 6371008.8;
    const MAX_ACCURACY_M = 50;
    const MAX_SPEED_MPS = 12.5;
    const SIGNAL_TIMEOUT_MS = 20000;

    const toRad = n => n * Math.PI / 180;
    const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

    function isValidPoint(p) {
        return !!p
            && Number.isFinite(p.lat)
            && Number.isFinite(p.lng)
            && Math.abs(p.lat) <= 90
            && Math.abs(p.lng) <= 180;
    }

    // HAVERSINE DISTANCE

    function distanceM(a, b) {
        const h =
            Math.sin(toRad(b.lat - a.lat) / 2) ** 2
            + Math.cos(toRad(a.lat))
            * Math.cos(toRad(b.lat))
            * Math.sin(toRad(b.lng - a.lng) / 2) ** 2;

        return 2 * EARTH_RADIUS_M
            * Math.asin(Math.sqrt(clamp(h, 0, 1)));
    }

    // DISTANCE METER

    function createDistanceMeter() {

        let anchor = null;
        let lastTime = null;
        let speedMps = null;
        let jumps = 0;

        function reset() {
            anchor = null;
            lastTime = null;
            speedMps = null;
            jumps = 0;
        }

        function add(fix) {

            if (!isValidPoint(fix)
                || !Number.isFinite(fix.timestamp))
                return { accepted: false, reason: "invalid" };

            if (lastTime !== null
                && fix.timestamp <= lastTime)
                return { accepted: false, reason: "stale" };

            const accuracy = fix.accuracy;

            if (!Number.isFinite(accuracy)
                || accuracy < 0
                || accuracy > MAX_ACCURACY_M)
                return {
                    accepted: false,
                    reason: "accuracy",
                    accuracy
                };

            const reported =
                Number.isFinite(fix.speed)
                && fix.speed >= 0
                && fix.speed <= MAX_SPEED_MPS
                    ? fix.speed
                    : null;

            const current = {
                lat: fix.lat,
                lng: fix.lng,
                accuracy,
                timestamp: fix.timestamp
            };

            const smooth = n =>
                speedMps === null
                    ? n
                    : speedMps * 0.6 + n * 0.4;

            let deltaM = 0;
            let reanchored = false;

            if (!anchor || fix.discontinuity
                || (!fix.simulated
                    && lastTime !== null
                    && fix.timestamp - lastTime
                        > SIGNAL_TIMEOUT_MS)) {

                reanchored = true;
                anchor = current;
                speedMps = reported;
                jumps = 0;

            } else {

                const moved = distanceM(anchor, current);

                const seconds =
                    (current.timestamp - anchor.timestamp) / 1000;

                const threshold = clamp(
                    Math.hypot(anchor.accuracy, accuracy) * 0.5,
                    3,
                    20
                );

                if (moved >= threshold
                    && moved / seconds > MAX_SPEED_MPS) {

                    if (++jumps < 3)
                        return {
                            accepted: false,
                            reason: "jump"
                        };

                    anchor = current;
                    speedMps = reported;
                    jumps = 0;
                    reanchored = true;

                } else {

                    jumps = 0;

                    if (moved >= threshold) {

                        deltaM = moved;

                        speedMps = smooth(
                            reported ?? moved / seconds
                        );

                        anchor = current;

                    } else if (reported !== null) {

                        speedMps = smooth(reported);

                    } else if (
                        current.timestamp - anchor.timestamp >= 10000
                    ) {

                        speedMps = 0;

                    }
                }
            }

            lastTime = current.timestamp;

            return {
                accepted: true,
                deltaM,
                speedMps,
                accuracy,
                reanchored
            };
        }

        return { add, reset };
    }

    // ROUTE GEOMETRY

    function buildRoute(rawPoints) {

        const points = [];
        const cumulative = [];

        for (const p of Array.isArray(rawPoints) ? rawPoints : []) {

            if (!isValidPoint(p)) continue;

            const previous = points[points.length - 1];

            if (previous
                && previous.lat === p.lat
                && previous.lng === p.lng)
                continue;

            cumulative.push(
                previous
                    ? cumulative[cumulative.length - 1]
                        + distanceM(previous, p)
                    : 0
            );

            points.push({
                lat: p.lat,
                lng: p.lng
            });
        }

        const lengthM = cumulative[cumulative.length - 1];

        return points.length >= 2 && lengthM > 0
            ? { points, cumulative, lengthM }
            : null;
    }

    function segmentIndexAt(route, m) {

        let lo = 0;
        let hi = route.points.length - 2;

        while (lo < hi) {

            const mid = (lo + hi + 1) >> 1;

            if (route.cumulative[mid] <= m)
                lo = mid;
            else
                hi = mid - 1;
        }

        return lo;
    }

    function pointAt(route, m) {

        m = clamp(m, 0, route.lengthM);

        const i = segmentIndexAt(route, m);
        const a = route.points[i];
        const b = route.points[i + 1];

        const t =
            (m - route.cumulative[i])
            / (route.cumulative[i + 1] - route.cumulative[i]);

        return {
            lat: a.lat + (b.lat - a.lat) * t,
            lng: a.lng + (b.lng - a.lng) * t
        };
    }

    function pointsUntil(route, m) {

        m = clamp(m, 0, route.lengthM);

        return route.points
            .slice(0, segmentIndexAt(route, m) + 1)
            .concat([pointAt(route, m)]);
    }

    function locateOnRoute(route, p, options = {}) {

        if (!route || !isValidPoint(p))
            return null;

        const from = Math.max(0, options.fromM ?? 0);

        const to = Math.min(
            route.lengthM,
            options.toM ?? route.lengthM
        );

        const maxOffset = options.maxOffsetM ?? Infinity;

        if (from > to)
            return null;

        const kx =
            Math.cos(toRad(p.lat))
            * toRad(1)
            * EARTH_RADIUS_M;

        const ky = toRad(1) * EARTH_RADIUS_M;

        let best = null;

        for (
            let i = segmentIndexAt(route, from);
            i <= segmentIndexAt(route, to);
            i++
        ) {

            const a = route.points[i];
            const b = route.points[i + 1];

            const ax = (a.lng - p.lng) * kx;
            const ay = (a.lat - p.lat) * ky;

            const dx = (b.lng - a.lng) * kx;
            const dy = (b.lat - a.lat) * ky;

            const length =
                route.cumulative[i + 1]
                - route.cumulative[i];

            const lo = clamp(
                (from - route.cumulative[i]) / length,
                0,
                1
            );

            const hi = clamp(
                (to - route.cumulative[i]) / length,
                0,
                1
            );

            const den = dx * dx + dy * dy;

            const t = clamp(
                den > 0
                    ? -(ax * dx + ay * dy) / den
                    : 0,
                lo,
                hi
            );

            const offsetM = Math.hypot(
                ax + t * dx,
                ay + t * dy
            );

            const candidate = {
                alongM: route.cumulative[i] + length * t,
                offsetM
            };

            if (offsetM > maxOffset)
                continue;

            if (options.mode === "earliest")
                return candidate;

            if (!best || offsetM < best.offsetM)
                best = candidate;
        }

        return best;
    }

    // REAL GPS TRACKER

    function isSupported() {
        return window.isSecureContext === true
            && "geolocation" in navigator;
    }

    function createTracker({ onFix, onSignal, onError }) {

        let watchId = null;
        let timer = null;
        let generation = 0;

        let startedAt = 0;
        let lastFixAt = null;
        let lastGoodTime = null;
        let signal = "idle";

        function setSignal(next) {

            if (signal === next)
                return;

            signal = next;

            onSignal?.(next);
        }

        function stop() {

            ++generation;

            if (watchId !== null)
                navigator.geolocation.clearWatch(watchId);

            if (timer !== null)
                clearInterval(timer);

            watchId = null;
            timer = null;
            lastFixAt = null;
            lastGoodTime = null;

            setSignal("idle");
        }

        function start() {

            if (watchId !== null)
                return;

            if (!isSupported()) {
                onError?.("unsupported");
                return;
            }

            const token = ++generation;

            startedAt = Date.now();
            lastFixAt = null;
            lastGoodTime = null;

            setSignal("acquiring");

            try {

                watchId = navigator.geolocation.watchPosition(

                    position => {

                        if (token !== generation)
                            return;

                        const c = position.coords;
                        const timestamp = position.timestamp;
                        const now = Date.now();

                        if (
                            !Number.isFinite(timestamp)
                            || timestamp < startedAt - 5000
                            || now - timestamp > SIGNAL_TIMEOUT_MS
                            || timestamp > now + 5000
                            || (
                                lastGoodTime !== null
                                && timestamp <= lastGoodTime
                            )
                        )
                            return;

                        const fix = {
                            lat: c.latitude,
                            lng: c.longitude,
                            accuracy: c.accuracy,
                            speed: c.speed,
                            timestamp,
                            simulated: false
                        };

                        if (
                            !isValidPoint(fix)
                            || !Number.isFinite(fix.accuracy)
                            || fix.accuracy < 0
                            || fix.accuracy > MAX_ACCURACY_M
                        ) {

                            setSignal("weak");
                            return;
                        }

                        fix.discontinuity =
                            lastGoodTime === null
                            || timestamp - lastGoodTime
                                > SIGNAL_TIMEOUT_MS;

                        lastGoodTime = timestamp;
                        lastFixAt = now;

                        setSignal("ok");

                        onFix(fix);
                    },

                    err => {

                        if (token !== generation)
                            return;

                        if (err?.code === 1) {

                            stop();

                            onError?.("denied");

                        } else {

                            setSignal(
                                lastFixAt === null
                                    ? "unavailable"
                                    : "lost"
                            );
                        }
                    },

                    {
                        enableHighAccuracy: true,
                        maximumAge: 0,
                        timeout: 15000
                    }
                );

                timer = setInterval(() => {

                    if (
                        Date.now() - (lastFixAt ?? startedAt)
                        > SIGNAL_TIMEOUT_MS
                    ) {

                        setSignal(
                            lastFixAt === null
                                ? "unavailable"
                                : "lost"
                        );
                    }

                }, 2000);

            } catch {

                stop();

                onError?.("unsupported");
            }
        }

        return {
            start,
            stop,

            get active() {
                return watchId !== null;
            },

            get signal() {
                return signal;
            },

            get lastFixAt() {
                return lastFixAt;
            }
        };
    }

    // GPS SIMULATOR

    function createSimulator({

        route,
        loop = false,
        speedMps,
        rate = 1,
        startAtM = 0,
        onFix,
        onEnd

    }) {

        let positionM = loop
            ? Math.max(0, startAtM) % route.lengthM
            : clamp(startAtM, 0, route.lengthM);

        let simTime = Date.now();
        let lastTick = 0;
        let timer = null;
        let ended = false;

        function emit(speed, discontinuity = false) {

            onFix({

                ...pointAt(route, positionM),

                accuracy: 5,
                speed,

                timestamp: Math.round(simTime),

                simulated: true,
                discontinuity

            });
        }

        function stop() {

            if (timer !== null)
                clearInterval(timer);

            timer = null;
        }

        function tick() {

            const now = performance.now();

            const dt = (now - lastTick) * rate;

            lastTick = now;

            simTime += dt;

            const speed = speedMps
                * (1 + 0.04 * Math.sin(simTime / 60000));

            positionM += speed * dt / 1000;

            if (positionM >= route.lengthM) {

                if (loop) {

                    positionM %= route.lengthM;

                    emit(speed, true);

                    return;
                }

                positionM = route.lengthM;

                emit(0);

                stop();

                ended = true;

                onEnd?.();

                return;
            }

            emit(speed);
        }

        function start() {

            if (timer !== null || ended)
                return;

            lastTick = performance.now();

            emit(speedMps, true);

            timer = setInterval(tick, 1000);
        }

        return {
            start,
            stop,

            get active() {
                return timer !== null;
            },

            get positionM() {
                return positionM;
            }
        };
    }

    // PUBLIC API

    window.BMQGps = Object.freeze({

        MAX_ACCURACY_M,

        distanceM,
        isValidPoint,
        isSupported,

        createDistanceMeter,

        buildRoute,
        pointAt,
        pointsUntil,
        locateOnRoute,

        createTracker,
        createSimulator

    });

})();
