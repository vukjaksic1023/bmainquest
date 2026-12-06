/* ============================================================
   BMAINQUEST - MARATHON PAGE (js/marathon.js)
   Team: Peace N Love

   Requires (loaded before this file, all with defer):
   - Supabase SDK + js/config.js  -> global db
   - Leaflet (optional; the page works without the map)

   This file has three parts:
   PART A. GPS MODULE     -> window.BMQGps
   PART B. MAP MODULE     -> window.BMQMap
   PART C. MARATHON PAGE  (uses parts A and B)

   Database tables used (see shared SQL schema):
   - privacy_preferences  (read)
   - marathons            (read, published only)
   - water_stations       (read)
   - training_sessions    (insert, training_type = 'marathon')
   - gps_points           (insert, only with full GPS consent)

   AI MODULE INTEGRATION (for the AI Coach team member):
   - Event on document: "bmainquest:marathon-metrics"
     event.detail = metrics object (no GPS coordinates).
   - window.BMainQuestMarathon.getMetrics()
   - window.BMainQuestMarathon.showCoachMessage(text)
   - window.BMainQuestMarathon.clearCoachMessage()

   CONTENTS:

   01. CONSTANTS AND ELEMENTS
   02. STATE
   03. FORMATTING HELPERS
   04. PRIVACY
   05. MARATHONS, ROUTE AND WATER STATIONS
   06. SESSION CLOCK
   07. TRACKING (GPS AND SIMULATION)
   08. ROUTE PROGRESS
   09. METRICS AND AI DATA
   10. RENDERING
   11. SESSION CONTROLS
   12. SAVING TO SUPABASE
   13. INTERRUPTED SESSION RECOVERY
   14. SCREEN WAKE LOCK
   15. INITIALIZATION AND LOGOUT
============================================================ */

/* ############################################################
   PART A. GPS MODULE
############################################################ */

/* ============================================================
   GPS MODULE (part A of js/marathon.js)
   Team: Peace N Love

   GPS logic for the Marathon page.
   Exposes a single global: window.BMQGps

   CONTENTS:

   01. CONSTANTS AND GEO MATH (Haversine)
   02. DISTANCE METER (filters unreliable fixes)
   03. ROUTE GEOMETRY (length, interpolation, projection)
   04. REAL GPS TRACKER (Geolocation API watchPosition)
   05. SIMULATED GPS (clearly marked demo data)

   All distances are in meters, all times in milliseconds
   unless the name says otherwise. GPS values are estimates.
============================================================ */

(function () {

    "use strict";

    /* ============================================================
       01. CONSTANTS AND GEO MATH
    ============================================================ */

    const EARTH_RADIUS_M = 6371008.8;

    // Fixes with worse accuracy than this are ignored.
    const MAX_ACCURACY_M = 50;

    // ~2:13 min/km. Faster movement is treated as a GPS jump.
    const MAX_SPEED_MPS = 12.5;

    // After this many rejected jumps in a row, the new position
    // is trusted again (the previous anchor was probably wrong).
    const MAX_CONSECUTIVE_JUMPS = 3;

    // No fix for this long means the signal is lost.
    const SIGNAL_TIMEOUT_MS = 20000;

    // Without movement for this long the runner is standing still.
    const STATIONARY_AFTER_MS = 10000;

    function toRad(degrees) {
        return degrees * Math.PI / 180;
    }

    function isValidPoint(point) {
        return Boolean(point)
            && Number.isFinite(point.lat)
            && Number.isFinite(point.lng)
            && Math.abs(point.lat) <= 90
            && Math.abs(point.lng) <= 180;
    }

    // Haversine distance between two {lat, lng} points.
    function distanceM(a, b) {
        const dLat = toRad(b.lat - a.lat);
        const dLng = toRad(b.lng - a.lng);
        const h = Math.sin(dLat / 2) ** 2
            + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;

        return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
    }


    /* ============================================================
       02. DISTANCE METER
       Accumulates distance from GPS fixes and estimates speed.
       Rejects: invalid or old fixes, poor accuracy, GPS jumps.
       Small movements inside the accuracy radius are not counted,
       so standing still does not add "drift" distance.
    ============================================================ */

    function createDistanceMeter() {

        let anchor = null;
        let lastTimestamp = null;
        let speedMps = null;
        let jumpCount = 0;

        function reset() {
            anchor = null;
            lastTimestamp = null;
            speedMps = null;
            jumpCount = 0;
        }

        function add(fix) {
            if (!isValidPoint(fix) || !Number.isFinite(fix.timestamp)) {
                return { accepted: false, reason: "invalid" };
            }

            if (lastTimestamp !== null && fix.timestamp <= lastTimestamp) {
                return { accepted: false, reason: "stale" };
            }

            const accuracy = Number.isFinite(fix.accuracy) && fix.accuracy >= 0
                ? fix.accuracy
                : null;

            if (accuracy === null || accuracy > MAX_ACCURACY_M) {
                return { accepted: false, reason: "accuracy", accuracy };
            }

            const reportedSpeed = Number.isFinite(fix.speed)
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

            let deltaM = 0;

            if (!anchor) {
                anchor = current;
                speedMps = reportedSpeed;
            } else {
                const moved = distanceM(anchor, current);
                const seconds = (current.timestamp - anchor.timestamp) / 1000;
                const threshold = Math.max(
                    3,
                    Math.min(20, Math.hypot(anchor.accuracy, accuracy) * 0.5)
                );

                if (moved >= threshold && seconds > 0 && moved / seconds > MAX_SPEED_MPS) {
                    jumpCount += 1;

                    if (jumpCount < MAX_CONSECUTIVE_JUMPS) {
                        return { accepted: false, reason: "jump" };
                    }

                    // The old anchor was likely wrong: restart from here
                    // without adding the impossible distance.
                    jumpCount = 0;
                    anchor = current;
                    speedMps = reportedSpeed;
                    lastTimestamp = current.timestamp;

                    return { accepted: true, deltaM: 0, speedMps, accuracy };
                }

                jumpCount = 0;

                if (moved >= threshold) {
                    const sample = reportedSpeed ?? moved / seconds;

                    deltaM = moved;
                    speedMps = speedMps === null
                        ? sample
                        : speedMps * 0.6 + sample * 0.4;
                    anchor = current;
                } else if (reportedSpeed !== null) {
                    speedMps = speedMps === null
                        ? reportedSpeed
                        : speedMps * 0.6 + reportedSpeed * 0.4;
                } else if (current.timestamp - anchor.timestamp >= STATIONARY_AFTER_MS) {
                    speedMps = 0;
                }
            }

            lastTimestamp = current.timestamp;

            return { accepted: true, deltaM, speedMps, accuracy };
        }

        return { add, reset };
    }


    /* ============================================================
       03. ROUTE GEOMETRY
       A route is { points, cumulative, lengthM } where
       cumulative[i] is the distance from the start to points[i].
    ============================================================ */

    function buildRoute(rawPoints) {
        const points = [];

        for (const point of Array.isArray(rawPoints) ? rawPoints : []) {
            if (!isValidPoint(point)) continue;

            const previous = points[points.length - 1];

            if (previous && previous.lat === point.lat && previous.lng === point.lng) continue;

            points.push({ lat: point.lat, lng: point.lng });
        }

        if (points.length < 2) return null;

        const cumulative = [0];

        for (let i = 1; i < points.length; i++) {
            cumulative.push(cumulative[i - 1] + distanceM(points[i - 1], points[i]));
        }

        const lengthM = cumulative[cumulative.length - 1];

        return lengthM > 0 ? { points, cumulative, lengthM } : null;
    }

    // Index of the segment [i, i + 1] that contains distance m.
    function segmentIndexAt(route, m) {
        const { cumulative } = route;
        let low = 0;
        let high = cumulative.length - 2;

        while (low < high) {
            const mid = (low + high + 1) >> 1;

            if (cumulative[mid] <= m) low = mid;
            else high = mid - 1;
        }

        return low;
    }

    // Point located m meters along the route.
    function pointAt(route, m) {
        const clamped = Math.min(Math.max(m, 0), route.lengthM);
        const i = segmentIndexAt(route, clamped);
        const a = route.points[i];
        const b = route.points[i + 1];
        const segmentLength = route.cumulative[i + 1] - route.cumulative[i];
        const t = segmentLength > 0 ? (clamped - route.cumulative[i]) / segmentLength : 0;

        return {
            lat: a.lat + (b.lat - a.lat) * t,
            lng: a.lng + (b.lng - a.lng) * t
        };
    }

    // Route points from the start up to m meters (for "completed" line).
    function pointsUntil(route, m) {
        const clamped = Math.min(Math.max(m, 0), route.lengthM);
        const i = segmentIndexAt(route, clamped);

        return route.points.slice(0, i + 1).concat([pointAt(route, clamped)]);
    }

    // Closest point on segment a-b to p, using a local flat projection
    // (accurate for the short segments of a running route).
    function projectOnSegment(p, a, b) {
        const kx = Math.cos(toRad(p.lat)) * toRad(1) * EARTH_RADIUS_M;
        const ky = toRad(1) * EARTH_RADIUS_M;
        const ax = (a.lng - p.lng) * kx;
        const ay = (a.lat - p.lat) * ky;
        const bx = (b.lng - p.lng) * kx;
        const by = (b.lat - p.lat) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const lengthSq = dx * dx + dy * dy;
        const t = lengthSq > 0
            ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSq))
            : 0;
        const cx = ax + dx * t;
        const cy = ay + dy * t;

        return { t, offsetM: Math.hypot(cx, cy) };
    }

    /*
       Finds where point p lies on the route between fromM and toM.
       mode "nearest":  closest segment in the window.
       mode "earliest": first segment closer than maxOffsetM
                        (used to lock on without skipping ahead
                        when the course passes the same street twice).
       Returns { alongM, offsetM } or null.
    */
    function locateOnRoute(route, p, options = {}) {
        if (!route || !isValidPoint(p)) return null;

        const fromM = Math.max(0, options.fromM ?? 0);
        const toM = Math.min(route.lengthM, options.toM ?? route.lengthM);
        const mode = options.mode === "earliest" ? "earliest" : "nearest";
        const maxOffsetM = options.maxOffsetM ?? Infinity;

        if (toM < fromM) return null;

        const first = segmentIndexAt(route, fromM);
        const last = segmentIndexAt(route, toM);
        let best = null;

        for (let i = first; i <= last; i++) {
            const { t, offsetM } = projectOnSegment(p, route.points[i], route.points[i + 1]);
            const segmentLength = route.cumulative[i + 1] - route.cumulative[i];
            const alongM = Math.min(toM, Math.max(fromM, route.cumulative[i] + segmentLength * t));

            if (mode === "earliest") {
                if (offsetM <= maxOffsetM) return { alongM, offsetM };
            } else if (!best || offsetM < best.offsetM) {
                best = { alongM, offsetM };
            }
        }

        return best && best.offsetM <= maxOffsetM ? best : null;
    }


    /* ============================================================
       04. REAL GPS TRACKER
       Wraps navigator.geolocation.watchPosition.

       signal values:
       idle | acquiring | ok | weak | unavailable | lost

       onFix(fix)        fix = { lat, lng, accuracy, speed, timestamp }
       onSignal(signal)  signal changed
       onError(code)     "denied" | "unsupported" (tracking stopped)
    ============================================================ */

    function isSupported() {
        return window.isSecureContext === true && "geolocation" in navigator;
    }

    function createTracker({ onFix, onSignal, onError }) {

        let watchId = null;
        let generation = 0;
        let checkTimer = null;
        let startedAt = 0;
        let lastFixAt = null;
        let signal = "idle";

        function setSignal(next) {
            if (signal === next) return;
            signal = next;
            if (onSignal) onSignal(signal);
        }

        function stop() {
            generation += 1;

            if (watchId !== null) navigator.geolocation.clearWatch(watchId);
            if (checkTimer !== null) window.clearInterval(checkTimer);

            watchId = null;
            checkTimer = null;
            lastFixAt = null;
            setSignal("idle");
        }

        function handlePosition(position) {
            const coords = position.coords;
            const timestamp = Number.isFinite(position.timestamp) ? position.timestamp : Date.now();

            // Ignore cached positions from before tracking started.
            if (timestamp < startedAt - 5000) return;

            lastFixAt = Date.now();
            setSignal(Number.isFinite(coords.accuracy) && coords.accuracy <= MAX_ACCURACY_M ? "ok" : "weak");

            onFix({
                lat: coords.latitude,
                lng: coords.longitude,
                accuracy: coords.accuracy,
                speed: coords.speed,
                timestamp
            });
        }

        function handleError(error) {
            if (error && error.code === 1) {
                stop();
                if (onError) onError("denied");
                return;
            }

            // POSITION_UNAVAILABLE or TIMEOUT: the watch keeps running.
            setSignal(lastFixAt === null ? "unavailable" : "lost");
        }

        function checkSignal() {
            const reference = lastFixAt ?? startedAt;

            if (Date.now() - reference > SIGNAL_TIMEOUT_MS) {
                setSignal(lastFixAt === null ? "unavailable" : "lost");
            }
        }

        function start() {
            if (watchId !== null) return;

            if (!isSupported()) {
                if (onError) onError("unsupported");
                return;
            }

            const current = ++generation;

            startedAt = Date.now();
            lastFixAt = null;
            setSignal("acquiring");

            try {
                watchId = navigator.geolocation.watchPosition(
                    (position) => {
                        if (current === generation) handlePosition(position);
                    },
                    (error) => {
                        if (current === generation) handleError(error);
                    },
                    {
                        enableHighAccuracy: true,
                        maximumAge: 0,
                        timeout: 15000
                    }
                );
            } catch {
                stop();
                if (onError) onError("unsupported");
                return;
            }

            checkTimer = window.setInterval(checkSignal, 2000);
        }

        return {
            start,
            stop,
            get active() { return watchId !== null; },
            get signal() { return signal; },
            get lastFixAt() { return lastFixAt; }
        };
    }


    /* ============================================================
       05. SIMULATED GPS
       FOR DEMONSTRATION ONLY. Produces fake fixes that move along
       a given route at a fixed pace, optionally accelerated.
       The pages must label this mode as a simulation.

       onFix(fix)  same shape as the real tracker
       onEnd()     reached the end of a non-looping route
    ============================================================ */

    function createSimulator({ route, loop, speedMps, rate, startAtM, onFix, onEnd }) {

        let positionM = Math.max(0, startAtM || 0) % (loop ? route.lengthM : Infinity);
        let simTime = Date.now();
        let lastTick = null;
        let timer = null;
        let ended = false;

        if (!loop) positionM = Math.min(positionM, route.lengthM);

        function emit(currentSpeed) {
            const point = pointAt(route, positionM);

            onFix({
                lat: point.lat,
                lng: point.lng,
                accuracy: 5,
                speed: currentSpeed,
                timestamp: Math.round(simTime)
            });
        }

        function tick() {
            const now = performance.now();
            const deltaMs = (now - lastTick) * rate;

            lastTick = now;
            simTime += deltaMs;

            // Gentle, repeatable pace variation (±4 %).
            const currentSpeed = speedMps * (1 + 0.04 * Math.sin(simTime / 60000));

            positionM += currentSpeed * deltaMs / 1000;

            if (positionM >= route.lengthM) {
                if (loop) {
                    positionM %= route.lengthM;
                } else {
                    positionM = route.lengthM;
                    emit(0);
                    stop();
                    ended = true;
                    if (onEnd) onEnd();
                    return;
                }
            }

            emit(currentSpeed);
        }

        function start() {
            if (timer !== null || ended) return;

            lastTick = performance.now();
            emit(speedMps);
            timer = window.setInterval(tick, 1000);
        }

        function stop() {
            if (timer !== null) window.clearInterval(timer);
            timer = null;
        }

        return {
            start,
            stop,
            get active() { return timer !== null; },
            get positionM() { return positionM; }
        };
    }


    /* ============================================================
       PUBLIC API
    ============================================================ */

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

/* ############################################################
   PART B. MAP MODULE
############################################################ */

/* ============================================================
   MAP MODULE (part B of js/marathon.js)
   Team: Peace N Love

   Leaflet + OpenStreetMap helpers for the
   Marathon page. Exposes a single global: window.BMQMap

   Requires (loaded before this file):
   - Leaflet 1.9.4 (global L). If Leaflet could not load,
     createMap() returns null and pages keep working without a map.
   - Part A of this file (window.BMQGps) for route geometry.

   CONTENTS:

   01. CONSTANTS
   02. GEOJSON ROUTE PARSER
   03. MAP FACTORY
============================================================ */

(function () {

    "use strict";

    /* ============================================================
       01. CONSTANTS
    ============================================================ */

    const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

    const ATTRIBUTION =
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

    // Default view only (Belgrade city centre). Not a route.
    const DEFAULT_CENTER = [44.8125, 20.4612];
    const DEFAULT_ZOOM = 13;
    const FOLLOW_ZOOM = 16;

    const COLORS = {
        route: "#ffb52e",
        completed: "#ff6500",
        track: "#fff5e6",
        runnerFill: "#ff6500",
        runnerStroke: "#fff5e6",
        station: "#5cc8ff"
    };


    /* ============================================================
       02. GEOJSON ROUTE PARSER
       Accepts FeatureCollection, Feature, GeometryCollection,
       LineString and MultiLineString. GeoJSON order is
       [longitude, latitude]. Lines are joined in the stored order.
       Returns an array of { lat, lng } (may be empty).
    ============================================================ */

    function parseRouteGeoJson(geojson) {
        const lines = [];

        function collect(node, depth) {
            if (!node || typeof node !== "object" || depth > 6) return;

            switch (node.type) {
                case "FeatureCollection":
                    if (Array.isArray(node.features)) {
                        node.features.forEach((feature) => collect(feature, depth + 1));
                    }
                    break;

                case "Feature":
                    collect(node.geometry, depth + 1);
                    break;

                case "GeometryCollection":
                    if (Array.isArray(node.geometries)) {
                        node.geometries.forEach((geometry) => collect(geometry, depth + 1));
                    }
                    break;

                case "LineString":
                    if (Array.isArray(node.coordinates)) lines.push(node.coordinates);
                    break;

                case "MultiLineString":
                    if (Array.isArray(node.coordinates)) {
                        node.coordinates.forEach((line) => {
                            if (Array.isArray(line)) lines.push(line);
                        });
                    }
                    break;

                default:
                    break;
            }
        }

        collect(geojson, 0);

        const points = [];

        for (const line of lines) {
            for (const coordinate of line) {
                if (!Array.isArray(coordinate) || coordinate.length < 2) continue;

                const lng = Number(coordinate[0]);
                const lat = Number(coordinate[1]);

                if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
                if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;

                points.push({ lat, lng });
            }
        }

        return points;
    }


    /* ============================================================
       03. MAP FACTORY

       createMap(container, { onFollowChange, onTileProblem })
       Returns null when Leaflet is unavailable.
    ============================================================ */

    function isAvailable() {
        return typeof window.L !== "undefined" && typeof window.L.map === "function";
    }

    function toLatLng(point) {
        return [point.lat, point.lng];
    }

    function createMap(container, options = {}) {
        if (!container || !isAvailable()) return null;

        const L = window.L;

        const map = L.map(container, {
            center: DEFAULT_CENTER,
            zoom: DEFAULT_ZOOM,
            zoomControl: true,
            scrollWheelZoom: false,
            preferCanvas: true
        });

        let tileErrors = 0;
        let tileLoads = 0;

        L.tileLayer(TILE_URL, {
            maxZoom: 19,
            attribution: ATTRIBUTION,
            crossOrigin: true
        })
            .on("tileload", () => { tileLoads += 1; })
            .on("tileerror", () => {
                tileErrors += 1;
                if (options.onTileProblem && tileErrors === 3 && tileLoads === 0) {
                    options.onTileProblem();
                }
            })
            .addTo(map);

        const routeLine = L.polyline([], {
            color: COLORS.route,
            weight: 5,
            opacity: 0.55,
            interactive: false
        }).addTo(map);

        const completedLine = L.polyline([], {
            color: COLORS.completed,
            weight: 6,
            opacity: 0.95,
            interactive: false
        }).addTo(map);

        const trackLayer = L.layerGroup().addTo(map);
        const stationLayer = L.layerGroup().addTo(map);

        let trackSegment = null;
        let runnerMarker = null;
        let runnerPosition = null;
        let following = true;
        let routeBounds = null;

        function setFollowing(value) {
            if (following === value) return;
            following = value;
            if (options.onFollowChange) options.onFollowChange(following);
        }

        // Manual dragging stops auto-follow until "Recenter".
        map.on("dragstart", () => setFollowing(false));

        function setRoute(route) {
            completedLine.setLatLngs([]);

            if (!route) {
                routeLine.setLatLngs([]);
                routeBounds = null;
                return;
            }

            const latLngs = route.points.map(toLatLng);

            routeLine.setLatLngs(latLngs);
            routeBounds = L.latLngBounds(latLngs);

            if (!runnerPosition) {
                map.fitBounds(routeBounds, { padding: [24, 24], animate: false });
            }
        }

        function setCompleted(route, alongM) {
            if (!route || !Number.isFinite(alongM) || alongM <= 0) {
                completedLine.setLatLngs([]);
                return;
            }

            completedLine.setLatLngs(window.BMQGps.pointsUntil(route, alongM).map(toLatLng));
        }

        // stations: [{ name, latitude, longitude, label }]
        function setStations(stations) {
            stationLayer.clearLayers();

            for (const station of stations) {
                const marker = L.circleMarker([station.latitude, station.longitude], {
                    radius: 7,
                    color: "#0b2533",
                    weight: 2,
                    fillColor: COLORS.station,
                    fillOpacity: 1
                });

                // DOM content (not an HTML string): names come from the database.
                const tooltip = document.createElement("span");

                tooltip.textContent = station.label;
                marker.bindTooltip(tooltip, { direction: "top", offset: [0, -6] });
                marker.addTo(stationLayer);
            }
        }

        function startTrackSegment() {
            trackSegment = null;
        }

        function addTrackPoint(point) {
            if (!trackSegment) {
                trackSegment = L.polyline([], {
                    color: COLORS.track,
                    weight: 3,
                    opacity: 0.85,
                    dashArray: "1 6",
                    lineCap: "round",
                    interactive: false
                }).addTo(trackLayer);
            }

            trackSegment.addLatLng(toLatLng(point));
        }

        function clearTrack() {
            trackLayer.clearLayers();
            trackSegment = null;
        }

        function setRunner(point) {
            const isFirst = runnerPosition === null;

            runnerPosition = toLatLng(point);

            if (!runnerMarker) {
                runnerMarker = L.circleMarker(runnerPosition, {
                    radius: 8,
                    color: COLORS.runnerStroke,
                    weight: 3,
                    fillColor: COLORS.runnerFill,
                    fillOpacity: 1,
                    interactive: false
                }).addTo(map);
            } else {
                runnerMarker.setLatLng(runnerPosition);
            }

            if (following) {
                if (isFirst) map.setView(runnerPosition, FOLLOW_ZOOM, { animate: false });
                else map.panTo(runnerPosition, { animate: true, duration: 0.5 });
            }
        }

        function clearRunner() {
            if (runnerMarker) runnerMarker.remove();
            runnerMarker = null;
            runnerPosition = null;
        }

        function recenter() {
            setFollowing(true);

            if (runnerPosition) {
                map.setView(runnerPosition, Math.max(map.getZoom(), FOLLOW_ZOOM));
            } else if (routeBounds) {
                map.fitBounds(routeBounds, { padding: [24, 24] });
            } else {
                map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
            }
        }

        function showOverview() {
            if (routeBounds) map.fitBounds(routeBounds, { padding: [24, 24], animate: false });
            else map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
        }

        function invalidate() {
            map.invalidateSize({ pan: false });
        }

        return {
            setRoute,
            setCompleted,
            setStations,
            startTrackSegment,
            addTrackPoint,
            clearTrack,
            setRunner,
            clearRunner,
            recenter,
            showOverview,
            invalidate,
            get following() { return following; }
        };
    }


    /* ============================================================
       PUBLIC API
    ============================================================ */

    window.BMQMap = Object.freeze({
        isAvailable,
        parseRouteGeoJson,
        createMap
    });

})();

/* ############################################################
   PART C. MARATHON PAGE
############################################################ */

(function () {

    "use strict";

    /* ============================================================
       01. CONSTANTS AND ELEMENTS
    ============================================================ */

    // Official marathon distance, used only when no marathon is published.
    const STANDARD_MARATHON_M = 42195;

    const STORAGE_PREFIX = "bmq-marathon-session:";
    const STORAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
    const STORAGE_INTERVAL_MS = 5000;

    // GPS history: at most one stored point per 3 seconds.
    const POINT_MIN_INTERVAL_MS = 3000;
    const POINT_LIMIT = 20000;
    const POINT_BATCH_SIZE = 500;

    // Route matching.
    const ROUTE_MATCH_OFFSET_M = 60;
    const ROUTE_RELOCK_AFTER_M = 500;

    // Values below these are not meaningful enough to show.
    const MIN_DISTANCE_FOR_PACE_M = 200;
    const MIN_TIME_FOR_PACE_S = 30;
    const MIN_DISTANCE_FOR_ESTIMATE_M = 1000;
    const MIN_SPEED_FOR_PACE_KMH = 2;
    const SPEED_STALE_MS = 15000;

    // Simulation (TEST DATA): 5:30 min/km.
    const SIM_PACE_SEC_PER_KM = 330;
    const SIM_TEST_LOOP_RADIUS_M = 400;

    const LOCALE = "sr-Latn-RS";

    const $ = (id) => document.getElementById(id);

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

    const DEFAULT_COACH_TEXT = el.coachMessage.textContent.trim();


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

        // ready | running | paused | finished
        phase: "ready",
        startedAtIso: null,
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

    const meter = window.BMQGps.createDistanceMeter();

    const tracker = window.BMQGps.createTracker({
        onFix: handleFix,
        onSignal: () => renderGpsLine(),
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
        if (element.textContent !== text) element.textContent = text;
    }

    function formatNumber(value, digits) {
        return value.toLocaleString(LOCALE, {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits
        });
    }

    function formatKm(meters, digits = 2) {
        return formatNumber(Math.max(0, meters) / 1000, digits);
    }

    function formatClock(totalSeconds) {
        const total = Math.max(0, Math.floor(totalSeconds || 0));
        const pad = (n) => String(n).padStart(2, "0");

        return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total % 3600 / 60))}:${pad(total % 60)}`;
    }

    function formatPace(secondsPerKm) {
        if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return "—";

        const total = Math.round(secondsPerKm);

        return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")} /km`;
    }

    function formatSpeed(kmh) {
        return Number.isFinite(kmh) ? formatNumber(kmh, 1) : "—";
    }

    function formatEventDate(isoDate) {
        if (!isoDate) return "";

        const parsed = new Date(`${isoDate}T00:00:00`);

        return Number.isNaN(parsed.getTime())
            ? isoDate
            : parsed.toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" });
    }

    function roundTo(value, digits) {
        if (!Number.isFinite(value)) return null;

        const factor = 10 ** digits;

        return Math.round(value * factor) / factor;
    }

    function showPageStatus(message, type = "") {
        el.status.textContent = message;
        el.status.className = type ? `status ${type}` : "status";
        el.status.hidden = !message;
    }

    function showSummaryFeedback(message, type = "") {
        el.summaryFeedback.textContent = message;
        el.summaryFeedback.className = type ? `status ${type}` : "status";
        el.summaryFeedback.hidden = !message;
    }


    /* ============================================================
       04. PRIVACY
       Mirrors the RLS rules of training_sessions and gps_points.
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

    function renderPrivacyNotice() {
        let title = "";
        let description = "";

        if (!canTrackLocation()) {
            title = "Praćenje lokacije je isključeno";
            description = "GPS praćenje maratona radi tek kada na profilu uključiš praćenje lokacije. Simulacija je dostupna i bez toga.";
        } else if (!canSaveTraining()) {
            title = "Čuvanje treninga je isključeno";
            description = "Maraton možeš da pratiš, ali rezultat neće moći da se sačuva dok na profilu ne uključiš prikupljanje podataka o treningu.";
        }

        el.privacyNotice.hidden = !title;
        setText(el.privacyTitle, title);
        setText(el.privacyDesc, description);
    }


    /* ============================================================
       05. MARATHONS, ROUTE AND WATER STATIONS
    ============================================================ */

    function targetDistanceM() {
        return state.marathon?.distance_m > 0 ? state.marathon.distance_m : STANDARD_MARATHON_M;
    }

    function pickDefaultMarathon(marathons) {
        if (marathons.length === 0) return null;

        const today = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        const todayIso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

        // Nearest upcoming (or today's) race, otherwise the most recent one.
        return marathons.find((m) => m.event_date >= todayIso) ?? marathons[marathons.length - 1];
    }

    function populateMarathonSelect() {
        el.marathonSelect.replaceChildren();

        if (state.marathons.length === 0) {
            const option = document.createElement("option");

            option.value = "";
            option.textContent = "Nema objavljenih maratona";
            el.marathonSelect.append(option);
            el.marathonSelect.disabled = true;
            return;
        }

        for (const marathon of state.marathons) {
            const option = document.createElement("option");

            option.value = marathon.id;
            option.textContent = `${marathon.name} — ${formatEventDate(marathon.event_date)}`;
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
            state.route ? "trasa je dostupna" : "trasa još nije uneta"
        ];

        setText(el.raceMeta, parts.join(" · "));

        const description = typeof marathon.description === "string" ? marathon.description.trim() : "";

        el.raceDescription.hidden = !description;
        setText(el.raceDescription, description);
    }

    function renderStationsList() {
        el.stationsList.replaceChildren();

        const count = state.stations.length;

        setText(el.stationsCount, count === 1 ? "1 stanica" : `${count} stanica`);
        el.stationsEmpty.hidden = count > 0;
        el.stationsList.hidden = count === 0;

        for (const station of state.stations) {
            const item = document.createElement("li");
            const name = document.createElement("span");
            const km = document.createElement("span");
            const status = document.createElement("span");

            item.className = "station-item";
            item.dataset.stationId = station.id;
            name.className = "station-item__name";
            km.className = "station-item__km";
            status.className = "station-item__status";

            name.textContent = station.name;
            km.textContent = `${formatKm(station.distance_from_start_m, 1)} km`;

            item.append(name, km, status);
            el.stationsList.append(item);
        }
    }

    function updateStationStatuses(progressM, nextStation) {
        for (const item of el.stationsList.children) {
            const station = state.stations.find((s) => s.id === item.dataset.stationId);

            if (!station) continue;

            const status = item.querySelector(".station-item__status");
            let label;
            let phase;

            if (station.distance_from_start_m <= progressM) {
                label = "Prošla";
                phase = "passed";
            } else if (nextStation && station.id === nextStation.id) {
                label = `za ${formatKm(station.distance_from_start_m - progressM, 2)} km`;
                phase = "next";
            } else {
                label = `za ${formatKm(station.distance_from_start_m - progressM, 1)} km`;
                phase = "ahead";
            }

            setText(status, label);
            if (item.dataset.phase !== phase) item.dataset.phase = phase;
        }
    }

    function applyRouteToMap() {
        if (!mapView) return;

        mapView.setRoute(state.route);
        mapView.setStations(state.stations.map((station) => ({
            latitude: station.latitude,
            longitude: station.longitude,
            label: `${station.name} · ${formatKm(station.distance_from_start_m, 1)} km`
        })));

        if (!state.route) mapView.showOverview();
    }

    function renderMapNote() {
        let note = "";

        if (!mapView) {
            note = "Mapa trenutno nije dostupna (proveri internet vezu). Praćenje i metrike rade i bez mape.";
        } else if (state.mode === "sim" && !state.route) {
            note = "Simulacija koristi testnu kružnu putanju jer za izabranu trku nema unete trase.";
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
        const marathon = state.marathons.find((m) => m.id === marathonId) ?? null;

        state.marathon = marathon;
        state.stations = [];
        state.route = null;
        testLoop = null;

        if (marathon) {
            const points = window.BMQMap.parseRouteGeoJson(marathon.route_geojson);
            const route = window.BMQGps.buildRoute(points);

            // Very short geometry is treated as missing.
            state.route = route && route.lengthM >= 100 ? route : null;
        }

        el.marathonSelect.value = marathon ? marathon.id : "";
        renderRaceInfo();
        renderStationsList();
        applyRouteToMap();
        renderMapNote();
        render();

        if (!marathon) return;

        try {
            const { data, error } = await db
                .from("water_stations")
                .select("id, name, latitude, longitude, distance_from_start_m")
                .eq("marathon_id", marathon.id)
                .order("distance_from_start_m", { ascending: true });

            if (token !== state.selectionToken) return;
            if (error) throw error;

            state.stations = (Array.isArray(data) ? data : []).filter((station) =>
                Number.isFinite(station.latitude)
                && Number.isFinite(station.longitude)
                && Number.isFinite(station.distance_from_start_m)
            );
        } catch {
            if (token !== state.selectionToken) return;

            state.stations = [];
            setText(el.stationsEmpty, "Stanice za vodu trenutno nije moguće učitati.");
        }

        renderStationsList();
        applyRouteToMap();
        render();
    }

    el.marathonSelect.addEventListener("change", () => {
        if (state.phase !== "ready") return;

        setText(el.stationsEmpty, "Za izabranu trku još nema unetih stanica za vodu.");
        selectMarathon(el.marathonSelect.value);
    });


    /* ============================================================
       06. SESSION CLOCK
       Active time only; pauses are not counted.
       In simulation the clock runs faster by the chosen rate.
    ============================================================ */

    function activeMs() {
        const running = state.resumedAt === null ? 0 : (performance.now() - state.resumedAt) * state.clockRate;

        return state.accumulatedMs + running;
    }

    function freezeClock() {
        state.accumulatedMs = activeMs();
        state.resumedAt = null;
    }


    /* ============================================================
       07. TRACKING (GPS AND SIMULATION)
    ============================================================ */

    function getTestLoop() {
        if (testLoop) return testLoop;

        // TEST DATA ONLY: a circle around the default map centre.
        const center = { lat: 44.8125, lng: 20.4612 };
        const points = [];

        for (let i = 0; i <= 72; i++) {
            const angle = i / 72 * Math.PI * 2;

            points.push({
                lat: center.lat + Math.cos(angle) * SIM_TEST_LOOP_RADIUS_M / 111195,
                lng: center.lng + Math.sin(angle) * SIM_TEST_LOOP_RADIUS_M
                    / (111195 * Math.cos(center.lat * Math.PI / 180))
            });
        }

        testLoop = window.BMQGps.buildRoute(points);
        return testLoop;
    }

    function beginTracking() {
        meter.reset();
        state.needsRelock = true;
        state.speedMps = null;
        state.lastFixRealTime = null;

        if (mapView) mapView.startTrackSegment();

        if (state.mode === "sim") {
            const path = state.route ?? getTestLoop();
            const startAtM = state.route ? state.routeAlongM ?? 0 : state.coveredM;

            state.simEnded = false;
            simulator = window.BMQGps.createSimulator({
                route: path,
                loop: !state.route,
                speedMps: 1000 / SIM_PACE_SEC_PER_KM,
                rate: state.simRate,
                startAtM,
                onFix: handleFix,
                onEnd: () => {
                    state.simEnded = true;
                    renderGpsLine();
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

        if (simulator) simulator.stop();
        simulator = null;

        state.speedMps = null;
        renderGpsLine();
    }

    function handleFix(fix) {
        if (state.phase !== "running") return;

        const result = meter.add(fix);

        if (!result.accepted) {
            if (result.reason === "accuracy") state.lastAccuracy = result.accuracy;
            renderGpsLine();
            return;
        }

        state.coveredM += result.deltaM;
        state.speedMps = result.speedMps;
        state.lastAccuracy = result.accuracy;
        state.lastFixRealTime = performance.now();

        const point = { lat: fix.lat, lng: fix.lng };

        updateRouteProgress(point, result.accuracy);

        if (mapView) {
            mapView.addTrackPoint(point);
            mapView.setRunner(point);
        }

        recordPoint(fix, result.accuracy);
        render();
        persistSession(false);
    }

    function handleTrackerError(code) {
        if (state.phase !== "running") return;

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
        if (state.mode !== "gps" || !canStoreGpsHistory()) return;

        if (state.points.length >= POINT_LIMIT) {
            state.pointLimitReached = true;
            return;
        }

        if (
            state.lastPointTimestamp !== null
            && fix.timestamp - state.lastPointTimestamp < POINT_MIN_INTERVAL_MS
        ) return;

        state.lastPointTimestamp = fix.timestamp;
        state.points.push({
            latitude: fix.lat,
            longitude: fix.lng,
            accuracy_m: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
            recorded_at: new Date(fix.timestamp).toISOString()
        });
    }


    /* ============================================================
       08. ROUTE PROGRESS
       Projects the runner onto the route. Progress only moves
       forward and is searched in a window ahead of the last known
       position, so streets the course uses twice are handled.
       Route length is scaled to the official distance, because
       water stations are stored by official distance.
    ============================================================ */

    function updateRouteProgress(point, accuracy) {
        const route = state.mode === "sim" && !state.route ? null : state.route;

        if (!route) return;

        const maxOffsetM = ROUTE_MATCH_OFFSET_M + Math.min(Number.isFinite(accuracy) ? accuracy : 0, 50);
        const fromM = state.routeAlongM === null ? 0 : Math.max(0, state.routeAlongM - 100);
        let hit;

        if (state.needsRelock || state.routeAlongM === null) {
            hit = window.BMQGps.locateOnRoute(route, point, {
                fromM,
                toM: route.lengthM,
                mode: "earliest",
                maxOffsetM
            });
        } else {
            hit = window.BMQGps.locateOnRoute(route, point, {
                fromM,
                toM: state.routeAlongM + (state.coveredM - state.coveredAtLock) * 1.3 + 300,
                mode: "nearest",
                maxOffsetM
            });
        }

        if (hit) {
            state.routeAlongM = state.routeAlongM === null
                ? hit.alongM
                : Math.max(state.routeAlongM, hit.alongM);
            state.coveredAtLock = state.coveredM;
            state.needsRelock = false;
            state.onRoute = true;
        } else {
            state.onRoute = false;

            if (state.coveredM - state.coveredAtLock > ROUTE_RELOCK_AFTER_M) state.needsRelock = true;
        }

        if (mapView) mapView.setCompleted(route, state.routeAlongM);
    }

    function routeProgressM() {
        if (!state.route || state.routeAlongM === null) return null;

        return state.routeAlongM * targetDistanceM() / state.route.lengthM;
    }


    /* ============================================================
       09. METRICS AND AI DATA
    ============================================================ */

    function speedIsFresh() {
        if (state.phase !== "running" || state.lastFixRealTime === null) return false;
        if (state.mode === "sim") return !state.simEnded;

        return performance.now() - state.lastFixRealTime <= SPEED_STALE_MS
            && (tracker.signal === "ok" || tracker.signal === "weak");
    }

    function computeMetrics() {
        const elapsedSeconds = activeMs() / 1000;
        const target = targetDistanceM();
        const routeProgress = routeProgressM();
        const progressSource = routeProgress === null ? "gps" : "route";
        const progressM = Math.min(target, Math.max(0, routeProgress ?? state.coveredM));
        const remainingM = Math.max(0, target - progressM);

        const averagePace = state.coveredM >= MIN_DISTANCE_FOR_PACE_M && elapsedSeconds >= MIN_TIME_FOR_PACE_S
            ? elapsedSeconds / (state.coveredM / 1000)
            : null;

        const averageSpeedKmh = averagePace ? 3600 / averagePace : null;

        const currentSpeedKmh = speedIsFresh() && Number.isFinite(state.speedMps)
            ? state.speedMps * 3.6
            : null;

        const currentPace = currentSpeedKmh !== null && currentSpeedKmh >= MIN_SPEED_FOR_PACE_KMH
            ? 3600 / currentSpeedKmh
            : null;

        const estimate = averagePace !== null && state.coveredM >= MIN_DISTANCE_FOR_ESTIMATE_M
            ? elapsedSeconds + averagePace * remainingM / 1000
            : null;

        const nextStation = state.stations.find((s) => s.distance_from_start_m > progressM) ?? null;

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
            nextStationDistanceM: nextStation ? nextStation.distance_from_start_m - progressM : null
        };
    }

    // Structured data for the AI module. Contains no coordinates.
    function buildAiMetrics(m) {
        return Object.freeze({
            distanceKm: roundTo(state.coveredM / 1000, 3),
            elapsedSeconds: Math.floor(m.elapsedSeconds),
            currentSpeedKmh: roundTo(m.currentSpeedKmh, 1),
            currentPaceSecPerKm: roundTo(m.currentPace, 0),
            averagePaceSecPerKm: roundTo(m.averagePace, 0),
            remainingDistanceKm: roundTo(m.remainingM / 1000, 3),
            nextWaterStationDistanceKm: roundTo(
                m.nextStationDistanceM === null ? null : m.nextStationDistanceM / 1000,
                3
            ),
            trackingActive: state.phase === "running" && (tracker.active || Boolean(simulator?.active)),

            // Additional context
            averageSpeedKmh: roundTo(m.averageSpeedKmh, 1),
            estimatedFinishSeconds: roundTo(m.estimate, 0),
            targetDistanceKm: roundTo(m.target / 1000, 3),
            progressPercent: roundTo(m.progressM / m.target * 100, 1),
            progressSource: m.progressSource,
            onRoute: state.route ? state.onRoute : null,
            nextWaterStationName: m.nextStation ? m.nextStation.name : null,
            marathonId: state.marathon ? state.marathon.id : null,
            marathonName: state.marathon ? state.marathon.name : null,
            gpsSignal: state.mode === "sim" ? "simulated" : tracker.signal,
            sessionState: state.phase,
            simulated: state.mode === "sim",
            updatedAt: new Date().toISOString()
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
        const locked = phase !== "ready";

        setText(el.sessionBadge, PHASE_LABELS[phase]);
        el.sessionBadge.dataset.phase = phase;
        el.simBadge.hidden = state.mode !== "sim";

        el.marathonSelect.disabled = locked || state.marathons.length === 0;
        el.modeFieldset.disabled = locked;
        el.simOptions.hidden = state.mode !== "sim";

        const startLabels = {
            ready: state.mode === "sim" ? "Pokreni simulaciju" : "Pokreni praćenje",
            running: "Pauziraj",
            paused: "Nastavi",
            finished: "Završeno"
        };

        setText(el.startButton, startLabels[phase]);
        el.startButton.dataset.phase = phase;
        el.startButton.disabled = phase === "finished"
            || (phase === "ready" && state.mode === "gps" && !canTrackLocation());
        el.finishButton.disabled = phase !== "running" && phase !== "paused";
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
                message = "Simulacija ne koristi tvoju lokaciju.";
            }
        } else if (state.phase !== "running") {
            message = state.phase === "paused" ? "GPS je pauziran." : "GPS nije aktivan.";
        } else {
            const accuracy = Number.isFinite(state.lastAccuracy) ? Math.round(state.lastAccuracy) : null;

            switch (tracker.signal) {
                case "acquiring":
                    message = "Traženje GPS signala…";
                    break;
                case "ok":
                    message = `GPS povezan · preciznost ±${accuracy ?? "?"} m`;
                    tone = "ok";
                    break;
                case "weak":
                    message = `Slab GPS signal${accuracy !== null ? ` (±${accuracy} m)` : ""}. Čeka se preciznije očitavanje.`;
                    tone = "warn";
                    break;
                case "unavailable":
                    message = "Lokacija trenutno nije dostupna. Pokušavam ponovo…";
                    tone = "warn";
                    break;
                case "lost":
                    message = "GPS signal je izgubljen. Vreme teče, a distanca se nastavlja kada se signal vrati.";
                    tone = "warn";
                    break;
                default:
                    message = "GPS nije aktivan.";
            }

            if (state.route && state.routeAlongM !== null && !state.onRoute && tone === "ok") {
                message += " · van trase";
                tone = "warn";
            }
        }

        setText(el.gpsLine, message);
        el.gpsLine.dataset.tone = tone;
    }

    function render() {
        const m = computeMetrics();
        const percent = Math.min(100, m.progressM / m.target * 100);

        setText(el.distance, formatKm(state.coveredM));
        setText(el.progressSource, m.progressSource === "route" ? "Napredak po trasi" : "Napredak po GPS distanci");
        el.progressFill.style.width = `${percent}%`;
        el.progressBar.setAttribute("aria-valuenow", String(Math.floor(percent)));
        setText(el.percent, `${formatNumber(Math.floor(percent * 10) / 10, 1)}% trase`);
        setText(el.remaining, `Preostalo: ${formatKm(m.remainingM)} km`);

        setText(el.elapsed, formatClock(m.elapsedSeconds));
        setText(el.currentPace, formatPace(m.currentPace));
        setText(el.currentSpeed, `Brzina: ${formatSpeed(m.currentSpeedKmh)} km/h`);
        setText(el.averagePace, formatPace(m.averagePace));
        setText(el.averageSpeed, `Prosečna brzina: ${formatSpeed(m.averageSpeedKmh)} km/h`);
        setText(el.estimate, m.estimate === null ? "—" : formatClock(m.estimate));

        if (state.stations.length === 0) {
            setText(el.water, "—");
            setText(el.waterName, "Nema podataka o stanicama");
        } else if (!m.nextStation) {
            setText(el.water, "—");
            setText(el.waterName, "Sve stanice su prođene");
        } else {
            setText(el.water, `${formatKm(m.nextStationDistanceM)} km`);
            setText(el.waterName, m.nextStation.name);
        }

        updateStationStatuses(m.progressM, m.nextStation);
        renderControls();

        lastMetrics = buildAiMetrics(m);
        document.dispatchEvent(new CustomEvent("bmainquest:marathon-metrics", { detail: lastMetrics }));
    }

    function startTicking() {
        if (tickTimer !== null) return;

        tickTimer = window.setInterval(() => {
            render();
            renderGpsLine();
            persistSession(false);
        }, 1000);
    }

    function stopTicking() {
        if (tickTimer !== null) window.clearInterval(tickTimer);
        tickTimer = null;
    }


    /* ============================================================
       11. SESSION CONTROLS
    ============================================================ */

    function resetSessionData() {
        state.startedAtIso = null;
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
            mapView.setCompleted(state.route, 0);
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
                setText(el.gpsLine, "Ovaj pregledač ne podržava GPS ili stranica nije otvorena preko HTTPS veze.");
                el.gpsLine.dataset.tone = "error";
                return;
            }
        }

        el.restoreBanner.hidden = true;
        resetSessionData();

        state.startedAtIso = new Date().toISOString();
        state.clockRate = state.mode === "sim" ? state.simRate : 1;
        state.phase = "running";
        state.resumedAt = performance.now();

        el.summarySection.hidden = true;
        beginTracking();
        startTicking();
        syncWakeLock();
        render();
        persistSession(true);
    }

    function pauseSession() {
        if (state.phase !== "running") return;

        freezeClock();
        state.phase = "paused";
        endTracking();
        stopTicking();
        syncWakeLock();
        render();
        persistSession(true);
    }

    function resumeSession() {
        if (state.phase !== "paused") return;

        if (state.mode === "gps" && !canTrackLocation()) {
            renderPrivacyNotice();
            return;
        }

        state.clockRate = state.mode === "sim" ? state.simRate : 1;
        state.phase = "running";
        state.resumedAt = performance.now();

        beginTracking();
        startTicking();
        syncWakeLock();
        render();
        persistSession(true);
    }

    function finishSession() {
        if (state.phase !== "running" && state.phase !== "paused") return;

        if (state.phase === "running") freezeClock();

        state.phase = "finished";
        endTracking();
        stopTicking();
        syncWakeLock();
        render();
        persistSession(true);
        renderSummary();

        el.summarySection.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    function newSession() {
        if (state.phase === "finished" && !state.saved) {
            const confirmed = window.confirm("Rezultat nije sačuvan. Da li sigurno želiš da ga odbaciš?");

            if (!confirmed) return;
        }

        clearPersistedSession();
        resetSessionData();
        state.phase = "ready";
        el.summarySection.hidden = true;
        showSummaryFeedback("");
        render();
        renderGpsLine();
    }

    el.startButton.addEventListener("click", () => {
        if (state.phase === "ready") startSession();
        else if (state.phase === "running") pauseSession();
        else if (state.phase === "paused") resumeSession();
    });

    el.finishButton.addEventListener("click", () => {
        const confirmed = window.confirm("Završiti maratonski režim? Praćenje će se zaustaviti.");

        if (confirmed) finishSession();
    });

    el.newButton.addEventListener("click", newSession);

    el.modeFieldset.addEventListener("change", (event) => {
        if (state.phase !== "ready") return;

        if (event.target.name === "tracking-mode") {
            state.mode = event.target.value === "sim" ? "sim" : "gps";
        }

        if (event.target === el.simRate) {
            const rate = Number(el.simRate.value);

            state.simRate = [1, 10, 30].includes(rate) ? rate : 10;
        }

        renderMapNote();
        renderGpsLine();
        render();
    });

    el.recenterButton.addEventListener("click", () => {
        if (mapView) mapView.recenter();
    });

    function renderSummary() {
        const m = computeMetrics();
        const rows = [
            ["Trka", state.marathon ? state.marathon.name : "Bez izabrane trke"],
            ["Režim", state.mode === "sim" ? "Simulacija (testni podaci)" : "GPS uređaja"],
            ["Pređena distanca (GPS)", `${formatKm(state.coveredM)} km`],
            ["Napredak", `${formatNumber(Math.floor(m.progressM / m.target * 1000) / 10, 1)}% od ${formatKm(m.target, 3)} km`],
            ["Aktivno vreme", formatClock(m.elapsedSeconds)],
            ["Prosečan tempo", formatPace(m.averagePace)],
            ["Prosečna brzina", `${formatSpeed(m.averageSpeedKmh)} km/h`]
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
            const row = document.createElement("div");
            const dt = document.createElement("dt");
            const dd = document.createElement("dd");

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
        el.historyLink.hidden = !state.saved;

        if (state.saved) {
            el.saveButton.disabled = true;
            setText(el.saveButton, "Sačuvano");
            setText(el.summaryBadge, "Sačuvano");
            el.summaryBadge.classList.add("is-ready");
            setText(el.newButton, "Nova sesija");
            return;
        }

        el.summaryBadge.classList.remove("is-ready");
        setText(el.summaryBadge, "Završeno");
        setText(el.newButton, "Odbaci rezultat");
        setText(el.saveButton, state.saving ? "Čuvanje…" : "Sačuvaj maraton");

        const tooShort = Math.round(state.coveredM) < 1 || Math.floor(activeMs() / 1000) < 1;

        el.saveButton.disabled = state.saving || !canSaveTraining() || tooShort;

        if (!canSaveTraining()) {
            showSummaryFeedback("Čuvanje nije moguće: na profilu je isključeno prikupljanje podataka o treningu.", "error");
        } else if (tooShort) {
            showSummaryFeedback("Zabeležena distanca je nula, pa ova sesija ne može da se sačuva.", "error");
        }
    }


    /* ============================================================
       12. SAVING TO SUPABASE
       1) training_sessions row (training_type = 'marathon')
       2) gps_points in batches (only with full GPS consent,
          never for simulated data)
    ============================================================ */

    async function saveSession() {
        if (state.phase !== "finished" || state.saved || state.saving) return;
        if (!canSaveTraining()) return;

        const distanceM = Math.round(state.coveredM);
        const durationSec = Math.floor(activeMs() / 1000);

        if (distanceM < 1 || durationSec < 1) return;

        state.saving = true;
        showSummaryFeedback("");
        renderSaveState();

        let sessionId = null;

        try {
            const { data, error } = await db
                .from("training_sessions")
                .insert({
                    user_id: state.user.id,
                    started_at: state.startedAtIso ?? new Date().toISOString(),
                    distance_m: distanceM,
                    duration_sec: durationSec,
                    training_type: "marathon",
                    source: state.mode === "sim" ? "demo" : "gps",
                    notes: state.marathon ? `Maratonski režim: ${state.marathon.name}` : null
                })
                .select("id")
                .single();

            if (error) throw error;

            sessionId = data.id;
        } catch (error) {
            state.saving = false;
            renderSaveState();
            showSummaryFeedback(
                `Maraton nije sačuvan${error?.message ? ` (${error.message})` : ""}. Pokušaj ponovo.`,
                "error"
            );
            return;
        }

        state.saved = true;
        state.savedSessionId = sessionId;
        el.historyLink.href = `training.html?session=${encodeURIComponent(sessionId)}`;

        let pointsMessage = "";

        if (state.mode === "gps" && canStoreGpsHistory() && state.points.length > 0) {
            const savedPoints = await saveGpsPoints(sessionId);

            pointsMessage = savedPoints === state.points.length
                ? ` Sačuvano je i ${savedPoints} GPS tačaka rute.`
                : ` GPS ruta je sačuvana delimično (${savedPoints} od ${state.points.length} tačaka).`;
        }

        state.saving = false;
        clearPersistedSession();
        renderSaveState();
        showSummaryFeedback(
            `Maraton je sačuvan u istoriji treninga.${pointsMessage}`,
            pointsMessage.includes("delimično") ? "error" : "success"
        );
    }

    async function saveGpsPoints(sessionId) {
        let saved = 0;

        for (let i = 0; i < state.points.length; i += POINT_BATCH_SIZE) {
            const batch = state.points.slice(i, i + POINT_BATCH_SIZE).map((point) => ({
                session_id: sessionId,
                user_id: state.user.id,
                latitude: point.latitude,
                longitude: point.longitude,
                accuracy_m: point.accuracy_m,
                recorded_at: point.recorded_at
            }));

            try {
                const { error } = await db.from("gps_points").insert(batch);

                if (error) throw error;

                saved += batch.length;
            } catch {
                break;
            }
        }

        return saved;
    }

    el.saveButton.addEventListener("click", saveSession);


    /* ============================================================
       13. INTERRUPTED SESSION RECOVERY
       Stores only totals (no coordinates) in this browser, so an
       accidental reload during the race does not lose the result.
    ============================================================ */

    function storageKey() {
        return state.user ? STORAGE_PREFIX + state.user.id : null;
    }

    function persistSession(force) {
        const key = storageKey();

        if (!key || state.phase === "ready" || state.saved) return;

        const now = Date.now();

        if (!force && now - lastPersistAt < STORAGE_INTERVAL_MS) return;

        lastPersistAt = now;

        try {
            localStorage.setItem(key, JSON.stringify({
                version: 1,
                savedAt: now,
                phase: state.phase,
                mode: state.mode,
                simRate: state.simRate,
                marathonId: state.marathon ? state.marathon.id : null,
                startedAtIso: state.startedAtIso,
                activeMs: activeMs(),
                coveredM: state.coveredM,
                routeAlongM: state.routeAlongM
            }));
        } catch {
            // Storage full or disabled: recovery is simply unavailable.
        }
    }

    function clearPersistedSession() {
        const key = storageKey();

        if (!key) return;

        try {
            localStorage.removeItem(key);
        } catch {
            // Ignore.
        }
    }

    function readPersistedSession() {
        const key = storageKey();

        if (!key) return null;

        try {
            const saved = JSON.parse(localStorage.getItem(key) || "null");

            const valid = saved
                && saved.version === 1
                && ["running", "paused", "finished"].includes(saved.phase)
                && ["gps", "sim"].includes(saved.mode)
                && Number.isFinite(saved.savedAt)
                && Date.now() - saved.savedAt < STORAGE_MAX_AGE_MS
                && Number.isFinite(saved.activeMs) && saved.activeMs >= 0
                && Number.isFinite(saved.coveredM) && saved.coveredM >= 0;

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
        const saved = readPersistedSession();

        if (!saved) return;

        const modeText = saved.mode === "sim" ? "simulacija" : "GPS";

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
        if (state.phase !== "ready") return;

        if (saved.marathonId && saved.marathonId !== state.marathon?.id
            && state.marathons.some((m) => m.id === saved.marathonId)) {
            await selectMarathon(saved.marathonId);
        }

        resetSessionData();

        state.mode = saved.mode;
        state.simRate = [1, 10, 30].includes(saved.simRate) ? saved.simRate : 10;
        state.startedAtIso = typeof saved.startedAtIso === "string" ? saved.startedAtIso : null;
        state.accumulatedMs = saved.activeMs;
        state.coveredM = saved.coveredM;
        state.coveredAtLock = saved.coveredM;
        state.routeAlongM = state.route && Number.isFinite(saved.routeAlongM)
            ? Math.min(Math.max(saved.routeAlongM, 0), state.route.lengthM)
            : null;
        state.restored = true;
        state.phase = saved.phase === "finished" ? "finished" : "paused";

        const modeInput = el.modeFieldset.querySelector(`input[value="${state.mode}"]`);

        if (modeInput) modeInput.checked = true;
        el.simRate.value = String(state.simRate);

        if (mapView && state.route && state.routeAlongM !== null) {
            mapView.setCompleted(state.route, state.routeAlongM);
        }

        renderMapNote();
        renderGpsLine();
        render();

        if (state.phase === "finished") renderSummary();
    }


    /* ============================================================
       14. SCREEN WAKE LOCK
    ============================================================ */

    let wakeLock = null;
    let wakeRequest = null;

    async function syncWakeLock() {
        const wanted = state.phase === "running" && document.visibilityState === "visible";

        if (!wanted) {
            const lock = wakeLock;

            wakeLock = null;
            if (lock) await lock.release().catch(() => {});
            return;
        }

        if (!("wakeLock" in navigator)) {
            setText(el.wakeLine, "Ovaj pregledač ne može da drži ekran uključenim. Isključi automatsko zaključavanje ekrana tokom trke.");
            return;
        }

        if ((wakeLock && !wakeLock.released) || wakeRequest) return;

        try {
            wakeRequest = navigator.wakeLock.request("screen");

            const lock = await wakeRequest;

            if (state.phase !== "running" || document.visibilityState !== "visible") {
                await lock.release().catch(() => {});
                return;
            }

            wakeLock = lock;
            setText(el.wakeLine, "Ekran ostaje uključen dok traje praćenje.");
        } catch {
            setText(el.wakeLine, "Ekran nije moguće zadržati uključenim. Isključi automatsko zaključavanje ekrana tokom trke.");
        } finally {
            wakeRequest = null;
        }
    }

    document.addEventListener("visibilitychange", () => {
        syncWakeLock();

        if (document.visibilityState === "visible") {
            render();
            renderGpsLine();
        } else {
            persistSession(true);
        }
    });

    window.addEventListener("pagehide", () => persistSession(true));

    // Set before an intentional redirect (logout) to skip the warning.
    let allowUnload = false;

    window.addEventListener("beforeunload", (event) => {
        if (allowUnload) return;

        const unsaved = state.phase === "running"
            || state.phase === "paused"
            || (state.phase === "finished" && !state.saved);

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
            const { data, error } = await promise;

            return error ? fallbackValue : data ?? fallbackValue;
        } catch {
            return fallbackValue;
        }
    }

    function initMap() {
        mapView = window.BMQMap.createMap(el.map, {
            onFollowChange: (following) => {
                el.recenterButton.hidden = following;
            },
            onTileProblem: () => {
                setText(el.mapNote, "Pločice mape se ne učitavaju. Trasa i tvoja putanja su i dalje prikazane.");
                el.mapNote.hidden = false;
            }
        });

        if (!mapView) {
            el.map.hidden = true;
            el.mapLegend.hidden = true;
        }
    }

    // Browsers may restore form controls after a reload; read them.
    function syncModeFromForm() {
        const checked = el.modeFieldset.querySelector('input[name="tracking-mode"]:checked');
        const rate = Number(el.simRate.value);

        state.mode = checked && checked.value === "sim" ? "sim" : "gps";
        state.simRate = [1, 10, 30].includes(rate) ? rate : 10;
    }

    async function initMarathonPage() {
        if (typeof db === "undefined" || !db) {
            location.replace("index.html");
            return;
        }

        try {
            const { data: authData, error: authError } = await db.auth.getUser();

            if (authError || !authData?.user) {
                location.replace("index.html");
                return;
            }

            state.user = authData.user;
            setText(
                el.accountEmail,
                state.user.email ? `Prijavljen kao ${state.user.email}` : "Prijavljen korisnik"
            );

            const [privacy, marathons] = await Promise.all([
                safeQuery(
                    db
                        .from("privacy_preferences")
                        .select("training_data_collection, location_tracking, gps_history_collection")
                        .eq("user_id", state.user.id)
                        .maybeSingle(),
                    null
                ),
                safeQuery(
                    db
                        .from("marathons")
                        .select("id, name, event_date, distance_m, route_geojson, description")
                        .eq("is_published", true)
                        .order("event_date", { ascending: true }),
                    []
                )
            ]);

            state.privacy = privacy;
            state.marathons = Array.isArray(marathons) ? marathons : [];

            showPageStatus("");
            el.content.hidden = false;

            syncModeFromForm();
            initMap();
            populateMarathonSelect();
            renderPrivacyNotice();

            const initial = pickDefaultMarathon(state.marathons);

            await selectMarathon(initial ? initial.id : "");

            if (mapView) window.setTimeout(() => mapView.invalidate(), 50);

            renderGpsLine();
            offerRestore();
        } catch {
            showPageStatus("Nije moguće učitati stranicu maratona. Osveži stranicu.", "error");
        }
    }

    el.logout.addEventListener("click", async () => {
        if (state.phase === "running" || state.phase === "paused") {
            const confirmed = window.confirm("Praćenje je u toku. Odjavom se zaustavlja. Nastaviti?");

            if (!confirmed) return;

            pauseSession();
        }

        el.logout.disabled = true;

        try {
            const { error } = await db.auth.signOut();

            if (error) throw error;

            allowUnload = true;
            location.replace("index.html");
        } catch {
            showPageStatus("Odjava nije uspela.", "error");
            el.logout.disabled = false;
        }
    });


    /* ============================================================
       PUBLIC API FOR THE AI COACH MODULE
    ============================================================ */

    window.BMainQuestMarathon = Object.freeze({
        getMetrics() {
            return lastMetrics;
        },

        showCoachMessage(text) {
            const message = typeof text === "string" ? text.trim().slice(0, 1000) : "";

            if (!message) return;

            setText(el.coachMessage, message);
            setText(el.coachBadge, "Aktivno");
            el.coachBadge.classList.add("is-ready");
        },

        clearCoachMessage() {
            setText(el.coachMessage, DEFAULT_COACH_TEXT);
            setText(el.coachBadge, "Na čekanju");
            el.coachBadge.classList.remove("is-ready");
        }
    });

    initMarathonPage();

})();
