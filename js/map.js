/* ============================================================
   BMAINQUEST - SHARED MAP MODULE
   Team: Peace N Love
   File: js/map.js

   Dependencies:
   - Leaflet 1.9.4
   - js/gps.js

   Public API: window.BMQMap
============================================================ */

(function () {

    "use strict";

    const TILE_URL =
        "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

    const ATTRIBUTION =
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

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


    // ========================================================
    // 1. VALIDATION
    // ========================================================

    function isAvailable() {

        return typeof window.L !== "undefined"
            && typeof window.L.map === "function";

    }


    function isValidPoint(point) {

        return Boolean(point)
            && Number.isFinite(point.lat)
            && Number.isFinite(point.lng)
            && Math.abs(point.lat) <= 90
            && Math.abs(point.lng) <= 180;

    }


    function toLatLng(point) {

        return [point.lat, point.lng];

    }


    // ========================================================
    // 2. GEOJSON PARSER
    // ========================================================

    function parseRouteGeoJson(geojson) {

        const lines = [];

        function collect(node, depth) {

            if (!node
                || typeof node !== "object"
                || depth > 6)
                return;

            switch (node.type) {

                case "FeatureCollection":

                    if (Array.isArray(node.features)) {

                        node.features.forEach(
                            item => collect(item, depth + 1)
                        );

                    }

                    break;


                case "Feature":

                    collect(node.geometry, depth + 1);

                    break;


                case "GeometryCollection":

                    if (Array.isArray(node.geometries)) {

                        node.geometries.forEach(
                            item => collect(item, depth + 1)
                        );

                    }

                    break;


                case "LineString":

                    if (Array.isArray(node.coordinates)) {

                        lines.push(node.coordinates);

                    }

                    break;


                case "MultiLineString":

                    if (Array.isArray(node.coordinates)) {

                        node.coordinates.forEach(line => {

                            if (Array.isArray(line))
                                lines.push(line);

                        });

                    }

                    break;

            }

        }

        collect(geojson, 0);

        const points = [];

        for (const line of lines) {

            for (const coordinate of line) {

                if (!Array.isArray(coordinate)
                    || coordinate.length < 2)
                    continue;

                const point = {
                    lat: coordinate[1],
                    lng: coordinate[0]
                };

                if (isValidPoint(point))
                    points.push(point);

            }

        }

        return points;

    }


    // ========================================================
    // 3. MAP FACTORY
    // ========================================================

    function createMap(container, options = {}) {

        if (!container || !isAvailable())
            return null;

        const L = window.L;

        const map = L.map(container, {

            center: DEFAULT_CENTER,
            zoom: DEFAULT_ZOOM,

            minZoom: 2,
            maxZoom: 19,

            zoomControl: true,
            scrollWheelZoom: false,
            preferCanvas: true

        });


        // ====================================================
        // 4. OPENSTREETMAP TILE LAYER
        // ====================================================

        let tileLayer = null;
        let tilesEnabled = false;

        let tileErrors = 0;
        let tileLoads = 0;


        function setTilesEnabled(enabled) {

            enabled = enabled === true;

            if (enabled === tilesEnabled)
                return;

            if (enabled) {

                tileErrors = 0;
                tileLoads = 0;

                tileLayer = L.tileLayer(TILE_URL, {

                    maxZoom: 19,
                    attribution: ATTRIBUTION,
                    crossOrigin: true

                });

                tileLayer.on("tileload", () => {

                    tileLoads++;

                });

                tileLayer.on("tileerror", () => {

                    tileErrors++;

                    if (tileErrors === 3
                        && tileLoads === 0) {

                        options.onTileProblem?.();

                    }

                });

                tileLayer.addTo(map);

                tilesEnabled = true;

            } else {

                if (tileLayer) {

                    tileLayer.off();
                    tileLayer.remove();

                }

                tileLayer = null;
                tilesEnabled = false;

            }

        }


        // ====================================================
        // 5. MAP LAYERS
        // ====================================================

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
        let routeBounds = null;

        let following = true;
        let destroyed = false;


        // ====================================================
        // 6. AUTOMATIC FOLLOW
        // ====================================================

        function setFollowing(value) {

            value = Boolean(value);

            if (following === value)
                return;

            following = value;

            options.onFollowChange?.(following);

        }


        map.on("dragstart", () => {

            setFollowing(false);

        });


        // ====================================================
        // 7. MARATHON ROUTE
        // ====================================================

        function setRoute(route) {

            completedLine.setLatLngs([]);

            if (!route
                || !Array.isArray(route.points)
                || route.points.length < 2) {

                routeLine.setLatLngs([]);

                routeBounds = null;

                return;

            }

            const points = route.points
                .filter(isValidPoint)
                .map(toLatLng);

            if (points.length < 2) {

                routeLine.setLatLngs([]);
                routeBounds = null;

                return;

            }

            routeLine.setLatLngs(points);

            routeBounds = L.latLngBounds(points);

            if (!runnerPosition) {

                map.fitBounds(routeBounds, {

                    padding: [24, 24],
                    animate: false

                });

            }

        }


        function setCompleted(route, alongM) {

            if (!route
                || !Number.isFinite(alongM)
                || alongM <= 0
                || !window.BMQGps) {

                completedLine.setLatLngs([]);

                return;

            }

            const points = window.BMQGps
                .pointsUntil(route, alongM)
                .map(toLatLng);

            completedLine.setLatLngs(points);

        }


        // ====================================================
        // 8. WATER STATIONS
        // ====================================================

        function setStations(stations) {

            stationLayer.clearLayers();

            if (!Array.isArray(stations))
                return;

            for (const station of stations) {

                if (!station)
                    continue;

                const point = {

                    lat: station.latitude,
                    lng: station.longitude

                };

                if (!isValidPoint(point))
                    continue;

                const marker = L.circleMarker(
                    toLatLng(point),
                    {

                        radius: 7,
                        color: "#0b2533",
                        weight: 2,
                        fillColor: COLORS.station,
                        fillOpacity: 1

                    }
                );

                const tooltip =
                    document.createElement("span");

                tooltip.textContent = String(

                    station.label
                    ?? station.name
                    ?? "Stanica za vodu"

                ).slice(0, 300);

                marker.bindTooltip(tooltip, {

                    direction: "top",
                    offset: [0, -6]

                });

                marker.addTo(stationLayer);

            }

        }


        // ====================================================
        // 9. USER GPS TRACK
        // ====================================================

        function startTrackSegment() {

            trackSegment = null;

        }


        function addTrackPoint(point) {

            if (!isValidPoint(point))
                return;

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

            trackSegment.addLatLng(
                toLatLng(point)
            );

        }


        function clearTrack() {

            trackLayer.clearLayers();

            trackSegment = null;

        }


        // ====================================================
        // 10. RUNNER POSITION
        // ====================================================

        function setRunner(point) {

            if (!isValidPoint(point))
                return;

            const firstPosition =
                runnerPosition === null;

            runnerPosition = toLatLng(point);

            if (!runnerMarker) {

                runnerMarker = L.circleMarker(
                    runnerPosition,
                    {

                        radius: 8,
                        color: COLORS.runnerStroke,
                        weight: 3,
                        fillColor: COLORS.runnerFill,
                        fillOpacity: 1,
                        interactive: false

                    }
                ).addTo(map);

            } else {

                runnerMarker.setLatLng(
                    runnerPosition
                );

            }

            if (following) {

                if (firstPosition) {

                    map.setView(

                        runnerPosition,
                        FOLLOW_ZOOM,

                        { animate: false }

                    );

                } else {

                    map.panTo(runnerPosition, {

                        animate: false

                    });

                }

            }

        }


        function clearRunner() {

            map.stop();

            if (runnerMarker)
                runnerMarker.remove();

            runnerMarker = null;
            runnerPosition = null;

        }


        // ====================================================
        // 11. MAP NAVIGATION
        // ====================================================

        function recenter() {

            setFollowing(true);

            if (runnerPosition) {

                map.setView(

                    runnerPosition,

                    Math.max(
                        map.getZoom(),
                        FOLLOW_ZOOM
                    )

                );

            } else if (routeBounds) {

                map.fitBounds(routeBounds, {

                    padding: [24, 24]

                });

            } else {

                map.setView(
                    DEFAULT_CENTER,
                    DEFAULT_ZOOM
                );

            }

        }


        function showOverview() {

            if (routeBounds) {

                map.fitBounds(routeBounds, {

                    padding: [24, 24],
                    animate: false

                });

            } else {

                map.setView(

                    DEFAULT_CENTER,
                    DEFAULT_ZOOM,

                    { animate: false }

                );

            }

        }


        function fitTrack() {

            const bounds = L.latLngBounds([]);

            trackLayer.eachLayer(layer => {

                if (typeof layer.getBounds === "function") {

                    const layerBounds =
                        layer.getBounds();

                    if (layerBounds.isValid())
                        bounds.extend(layerBounds);

                }

            });

            if (!bounds.isValid())
                return;

            setFollowing(false);

            map.fitBounds(bounds, {

                padding: [24, 24],
                maxZoom: 17,
                animate: false

            });

        }


        function invalidate() {

            if (destroyed)
                return;

            map.invalidateSize({

                pan: false

            });

        }


        // ====================================================
        // 12. RESET AND CLEANUP
        // ====================================================

        function reset() {

            clearTrack();
            clearRunner();

            completedLine.setLatLngs([]);

            setFollowing(true);

            showOverview();

        }


        function destroy() {

            if (destroyed)
                return;

            setTilesEnabled(false);

            clearTrack();
            clearRunner();

            stationLayer.clearLayers();

            map.remove();

            routeBounds = null;

            destroyed = true;

        }


        // ====================================================
        // 13. INITIAL TILE SETTINGS
        // ====================================================

        if (options.tilesEnabled === true) {

            setTilesEnabled(true);

        }


        // ====================================================
        // 14. PUBLIC MAP INSTANCE API
        // ====================================================

        return {

            setRoute,
            setCompleted,
            setStations,

            startTrackSegment,
            addTrackPoint,
            clearTrack,

            setRunner,
            clearRunner,

            setTilesEnabled,

            recenter,
            showOverview,
            fitTrack,

            invalidate,
            reset,
            destroy,

            get following() {

                return following;

            },

            get tilesEnabled() {

                return tilesEnabled;

            }

        };

    }


    // ========================================================
    // 15. PUBLIC MODULE API
    // ========================================================

    window.BMQMap = Object.freeze({

        isAvailable,
        parseRouteGeoJson,
        createMap

    });

})();
