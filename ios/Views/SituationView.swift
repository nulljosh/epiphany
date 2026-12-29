import CoreLocation
import MapKit
import Network
import SwiftUI
import UIKit

private func aqiSwiftColor(_ aqi: Int) -> Color {
    if aqi <= 50 { return .green }
    if aqi <= 100 { return .yellow }
    if aqi <= 150 { return .orange }
    return .red
}

enum MapLayerStyle: String, CaseIterable {
    case hybrid, satellite, standard, terrain

    var label: String {
        switch self {
        case .hybrid:    return "Hybrid"
        case .satellite: return "Satellite"
        case .standard:  return "Standard"
        case .terrain:   return "Terrain"
        }
    }

    var icon: String {
        switch self {
        case .hybrid:    return "map.fill"
        case .satellite: return "globe.americas.fill"
        case .standard:  return "map"
        case .terrain:   return "mountain.2"
        }
    }

    // Points of interest are excluded everywhere: Apple's own POI pins (e.g. a
    // plain red marker for a school) mixed inconsistently with our custom
    // category icons for the same places. Only our own data layers draw pins now.
    var mapStyle: MapStyle {
        switch self {
        case .hybrid:    return .hybrid(elevation: .realistic, pointsOfInterest: .excludingAll)
        case .satellite: return .imagery(elevation: .realistic)
        case .standard:  return .standard(elevation: .realistic, pointsOfInterest: .excludingAll)
        case .terrain:   return .standard(elevation: .realistic, pointsOfInterest: .excludingAll)
        }
    }
}

private enum VenueCategory: String, CaseIterable {
    case restaurant, gas, groceries, coffee, parks, shopping

    var label: String { rawValue.capitalized }

    var icon: String {
        switch self {
        case .restaurant: return "fork.knife"
        case .gas:        return "fuelpump.fill"
        case .groceries:  return "cart.fill"
        case .coffee:     return "cup.and.saucer.fill"
        case .parks:      return "leaf.fill"
        case .shopping:   return "bag.fill"
        }
    }

    var poiCategory: MKPointOfInterestCategory {
        switch self {
        case .restaurant: return .restaurant
        case .gas:        return .gasStation
        case .groceries:  return .foodMarket
        case .coffee:     return .cafe
        case .parks:      return .park
        case .shopping:   return .store
        }
    }

    var tint: Color {
        switch self {
        case .restaurant: return .orange
        case .gas:        return .yellow
        case .groceries:  return .green
        case .coffee:     return Color(red: 0.59, green: 0.39, blue: 0.2)
        case .parks:      return Palette.sand
        case .shopping:   return .pink
        }
    }
}

struct SituationView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var locationManager = LocationManager()
    @State private var mapPosition = MapCameraPosition.region(LocationManager.fallbackRegion)

    @State private var earthquakes: [Earthquake] = []
    @State private var flights: [Flight] = []
    @State private var incidents: [Incident] = []
    @State private var weatherAlerts: [WeatherAlert] = []
    @State private var crimeIncidents: [CrimeIncident] = []
    @State private var localEvents: [LocalEvent] = []
    @State private var trafficData: TrafficData?
    @State private var wildfires: [Wildfire] = []
    @State private var aqiReadings: [AQIReading] = []

    @State private var error: String?
    @State private var flightStatusMessage: String?
    @State private var hasLoaded = false
    @State private var showLiveMap = false
    @State private var selectedEvent: MapEventDetail?
    @State private var loadTask: Task<Void, Never>?
    @State private var lastLoadedRegion: MKCoordinateRegion?
    /// Where the map went for your location, held until it has zoomed to fit the events there.
    @State private var fitRegion: MKCoordinateRegion?
    @State private var isLoadingData = false
    @State private var isOffline = false
    @State private var networkMonitor: NWPathMonitor?
    @State private var lastSnapshotSave: Date = .distantPast
    @State private var loadRegionId: UUID?
    @State private var flightAnimationTimer: Timer?
    @State private var lastFlightTick = Date()

    @AppStorage("showEarthquakes") private var showEarthquakes = true
    @AppStorage("showFlights") private var showFlights = true
    @AppStorage("showIncidents") private var showIncidents = true
    @AppStorage("showWeatherAlerts") private var showWeatherAlerts = true
    @AppStorage("showCrime") private var showCrime = true
    @AppStorage("showLocalEvents") private var showLocalEvents = true
    @AppStorage("showTraffic") private var showTraffic = true
    @AppStorage("showWildfires") private var showWildfires = true
    @AppStorage("showAQI") private var showAQI = true
    @AppStorage("mapWindowHours") private var mapWindowHours = 0
    @AppStorage("showHighAltFlights") private var showHighAltFlights = false
    @AppStorage("flights.hidden") private var hiddenFlightKinds = ""
    @AppStorage("showRainRadar") private var showRainRadar = false
    @AppStorage("showStorms") private var showStorms = true
    @State private var storms: [Storm] = []
    @State private var radarFrames: [RainRadar.Frame] = []
    @State private var radarCenter: CLLocationCoordinate2D?
    @State private var radarLonDelta: Double = 0
    @State private var mapWidth: CGFloat = 0
    @AppStorage("situation.mapLayer") private var mapLayerRaw = MapLayerStyle.standard.rawValue
    @State private var selectedVenueCategories: Set<VenueCategory> = Set(VenueCategory.allCases)
    @State private var venueResults: [VenueCategory: [MKMapItem]] = [:]
    @State private var isSearchingVenues = false
    @State private var selectedVenue: MKMapItem?
    @State private var showPlaces = false
    @State private var selectedListedPlace: LocalEvent?
    @State private var visibleRegion: MKCoordinateRegion?
    @State private var mapSearch = ""
    @State private var mapSearchError = false
    @State private var searchCompleter = MapSearchCompleter()
    @FocusState private var searchFocused: Bool
    @State private var locationZoomLevel = 0

    private var activeMapStyle: MapStyle {
        MapLayerStyle(rawValue: mapLayerRaw)?.mapStyle ?? .hybrid(elevation: .realistic)
    }

    private var currentRegion: MKCoordinateRegion {
        locationManager.region ?? LocationManager.fallbackRegion
    }

    var body: some View {
        Group {
            if showLiveMap {
                mapView
            } else {
                mapPlaceholder
            }
        }
        .ignoresSafeArea()
        .onAppear {
            startNetworkMonitor()
            guard !hasLoaded else { return }
            hasLoaded = true
            restoreSnapshot()
            showLiveMap = true
            locationManager.requestLocation()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { locationManager.retryAfterFallback(quiet: true) }
        }
        .onDisappear {
            networkMonitor?.cancel()
            networkMonitor = nil
            flightAnimationTimer?.invalidate()
            flightAnimationTimer = nil
        }
        .onReceive(Timer.publish(every: Flight.tick, on: .main, in: .common).autoconnect()) { now in
            let elapsed = min(now.timeIntervalSince(lastFlightTick), 1)
            lastFlightTick = now
            guard showFlights, !flights.isEmpty, !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
            updateFlightPositions(seconds: elapsed)
        }
        // Live layers go stale; reload the visible area every 5 minutes while the map is open.
        .onReceive(Timer.publish(every: 300, on: .main, in: .common).autoconnect()) { _ in
            guard !isOffline, !ProcessInfo.processInfo.isLowPowerModeEnabled, let region = visibleRegion ?? lastLoadedRegion else { return }
            Task { await loadData(region: region) }
        }
        .onChange(of: locationManager.locationUpdateCount) { _, _ in
            guard let region = locationManager.region else { return }
            let needsFlyTo = needsMapFlyTo(to: region)

            if needsFlyTo {
                mapPosition = .region(region)
            }
            fitRegion = needsFlyTo ? region : mapPosition.region
            guard !isOffline else { return }
            Task {
                await loadData(region: region)
            }
        }
        .onChange(of: isOffline) { _, offline in
            if !offline, let region = locationManager.region {
                Task { await loadData(region: region) }
            }
        }
        .sheet(item: $selectedEvent) { event in
            NavigationStack {
                SituationEventDetailView(event: event)
            }
            .presentationDetents([.medium, .large])
        }
    }

    // MARK: - Annotations

    @MapContentBuilder
    private var earthquakeAnnotations: some MapContent {
        if showEarthquakes {
            ForEach(Array(earthquakes.filter { MapWindow.allows($0.occurredAt, hours: mapWindowHours) }.prefix(maxAnnotationsPerCategory))) { quake in
                Annotation(quake.place ?? quake.title, coordinate: quake.coordinate) {
                    Button {
                        Haptics.impact(.light)
                        selectedEvent = .earthquake(quake)
                    } label: {
                        eventPin("waveform.path.ecg", .orange, label: quake.place ?? "Earthquake")
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var visibleFlights: [Flight] {
        flights.filter { (showHighAltFlights || ($0.altitudeFeet ?? 0) <= 35000) && FlightKind.isShown($0, hidden: hiddenFlightKinds) }
    }

    @MapContentBuilder
    private var flightAnnotations: some MapContent {
        if showFlights {
            ForEach(visibleFlights) { flight in
                Annotation("Flight \(flight.callsign)", coordinate: flight.coordinate) {
                    Button {
                        Haptics.impact(.light)
                        selectedEvent = .flight(flight)
                    } label: {
                        FlightGlyph(headingDeg: flight.headingDeg)
                            .accessibilityLabel("Flight \(flight.callsign)")
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private let maxAnnotationsPerCategory = 50
    private let maxIncidentAnnotations = 25

    /// One grid for road incidents and traffic together, so a busy intersection reads as one badge.
    private enum RoadEvent: Identifiable {
        case incident(Incident), traffic(TrafficData.TrafficIncident)
        var id: String {
            switch self { case .incident(let i): return "i-\(i.id)"; case .traffic(let t): return "t-\(t.id)" }
        }
        var coordinate: CLLocationCoordinate2D? {
            switch self { case .incident(let i): return i.coordinate; case .traffic(let t): return t.coordinate }
        }
    }

    private var roadEvents: [RoadEvent] {
        var out: [RoadEvent] = []
        if showIncidents {
            // Both groups, as before the grid: road work first, then police, fire, closures.
            out += activeIncidents.prefix(maxIncidentAnnotations).map { .incident($0) }
            out += incidents.filter { $0.isInfrastructure }.prefix(15).map { .incident($0) }
        }
        if showTraffic { out += (trafficData?.incidents ?? []).map { .traffic($0) } }
        return out
    }

    @MapContentBuilder
    private var incidentAnnotations: some MapContent {
        let span = visibleRegion?.span ?? currentRegion.span
        ForEach(clusterByGrid(roadEvents, in: span) { $0.coordinate }) { cluster in
            if let event = cluster.single {
                switch event {
                case .incident(let incident):
                    Annotation(incident.title, coordinate: cluster.coordinate) {
                        Button {
                            Haptics.impact(.medium)
                            selectedEvent = .incident(incident)
                        } label: {
                            eventPin(incidentSymbol(incident.title), incidentColor(incident.title), label: incident.title)
                        }
                        .buttonStyle(.plain)
                    }
                case .traffic(let incident):
                    Annotation(incident.title ?? "Traffic", coordinate: cluster.coordinate) {
                        Button {
                            Haptics.impact(.light)
                            selectedEvent = .trafficIncident(incident)
                        } label: {
                            eventPin(incident.isResolved ? "checkmark" : "car.fill", incident.isResolved ? .green : .orange, label: incident.title ?? "Traffic")
                        }
                        .buttonStyle(.plain)
                    }
                }
            } else {
                Annotation(cluster.count >= 3 ? "\(cluster.count) on the road" : "", coordinate: cluster.coordinate) {
                    eventClusterPin(cluster.count, .orange, cluster.coordinate)
                }
            }
        }
    }

    /// Everything loaded that a saved place should count: incidents, crime and traffic.
    private var nearbyEventCoordinates: [CLLocationCoordinate2D] {
        incidents.map(\.coordinate) + crimeIncidents.map(\.coordinate) + (trafficData?.incidents ?? []).compactMap(\.coordinate)
    }

    private var activeIncidents: [Incident] {
        incidents.filter { !$0.isInfrastructure && MapWindow.allows($0.reportedAt, hours: mapWindowHours) }
    }


    private func incidentSymbol(_ title: String) -> String {
        let t = title.lowercased()
        if t.contains("police") { return "shield.fill" }
        if t.contains("fire") || t.contains("hydrant") { return "flame.fill" }
        if t.contains("hospital") || t.contains("emergency") { return "cross.fill" }
        if t.contains("construction") || t.contains("road_works") { return "cone.fill" }
        if t.contains("border") || t.contains("crossing") { return "person.fill.checkmark" }
        if t.contains("accident") || t.contains("crash") { return "exclamationmark.triangle.fill" }
        if t.contains("closure") || t.contains("blocked") { return "xmark.octagon.fill" }
        if t.contains("hazard") { return "exclamationmark.triangle.fill" }
        if t.contains("flood") || t.contains("water") { return "drop.fill" }
        return "exclamationmark.triangle.fill"
    }

    private func incidentColor(_ title: String) -> Color {
        let t = title.lowercased()
        if t.contains("police") { return .blue }
        if t.contains("fire") || t.contains("hydrant") { return .red }
        if t.contains("hospital") || t.contains("emergency") { return .red }
        if t.contains("accident") || t.contains("crash") { return .orange }
        if t.contains("construction") || t.contains("road_works") { return .yellow }
        if t.contains("closure") || t.contains("blocked") { return .red }
        if t.contains("hazard") { return .orange }
        return .orange
    }

    @MapContentBuilder
    private var weatherAnnotations: some MapContent {
        if showWeatherAlerts {
            ForEach(weatherAlerts) { alert in
                ForEach(Array(alert.polygons.enumerated()), id: \.offset) { _, ring in
                    MapPolygon(coordinates: ring)
                        .foregroundStyle(alert.fill.opacity(0.18))
                        .stroke(alert.fill.opacity(0.7), lineWidth: 1.5)
                }
            }
            ForEach(weatherAlerts) { alert in
                if let coord = alert.coordinate {
                    Annotation(alert.title, coordinate: coord) {
                        Button {
                            Haptics.impact(.medium)
                            selectedEvent = .weatherAlert(alert)
                        } label: {
                            eventPin("cloud.bolt.rain.fill", Palette.warningAmber, label: alert.title)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    @MapContentBuilder
    private var crimeAnnotations: some MapContent {
        if showCrime {
            ForEach(Array(crimeIncidents.filter { MapWindow.allows($0.timestamp, hours: mapWindowHours) }.prefix(maxAnnotationsPerCategory))) { crime in
                Annotation(crime.title, coordinate: crime.coordinate) {
                    Button {
                        Haptics.impact(.medium)
                        selectedEvent = .crime(crime)
                    } label: {
                        eventPin("light.beacon.max.fill", .red, label: crime.title)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    @MapContentBuilder
    private var localEventAnnotations: some MapContent {
        if showLocalEvents {
            // Same grid as venues; a dense city sent hundreds of single pins before.
            let span = visibleRegion?.span ?? currentRegion.span
            ForEach(clusterByGrid(locatableLocalEvents, in: span, cellsAcross: 8) { $0.coordinate }) { cluster in
                if let event = cluster.single {
                    Annotation(event.title, coordinate: cluster.coordinate) {
                        Button {
                            Haptics.impact(.light)
                            selectedEvent = .localEvent(event)
                        } label: {
                            MapGlyph(symbol: localEventIcon(event), tint: localEventTint(event))
                        }
                        .buttonStyle(.plain)
                    }
                } else {
                    Annotation("", coordinate: cluster.coordinate) {
                        eventClusterPin(cluster.count, Color(.systemGray), cluster.coordinate)
                            .accessibilityLabel("\(cluster.count) events")
                    }
                }
            }
        }
    }

    // Category-driven icon/tint so local events/places read the same as the
    // venue chips (colored icon in a circle) instead of a generic red pin.
    private func localEventIcon(_ event: LocalEvent) -> String {
        switch event.category {
        case "place": return "building.2.fill"
        case "attraction": return "star.fill"
        case "recreation": return "leaf.fill"
        case "community": return "megaphone.fill"
        case "education": return "graduationcap.fill"
        case "cemetery": return "building.columns.fill"
        default: return "mappin"
        }
    }

    private func localEventTint(_ event: LocalEvent) -> Color {
        switch event.category {
        case "place": return .gray
        case "attraction": return Palette.slate
        case "recreation": return Palette.sand
        case "community": return Palette.paleBlue
        case "education": return .blue
        case "cemetery": return .gray
        default: return .blue
        }
    }

    @MapContentBuilder
    private var wildfireAnnotations: some MapContent {
        if showWildfires {
            ForEach(wildfires) { fire in
                Annotation("Wildfire", coordinate: fire.coordinate) {
                    eventPin("flame.fill", .red, label: "Wildfire")
                }
            }
        }
    }

    @MapContentBuilder
    private var aqiAnnotations: some MapContent {
        if showAQI {
            ForEach(aqiReadings.prefix(10)) { reading in
                Annotation("AQI \(reading.displayAQI)", coordinate: reading.coordinate) {
                    Button {
                        Haptics.impact(.light)
                        selectedEvent = .aqi(reading)
                    } label: {
                        ZStack {
                            Circle()
                                .fill(aqiSwiftColor(reading.displayAQI).opacity(0.15))
                                .frame(width: 32, height: 32)
                            Circle()
                                .strokeBorder(aqiSwiftColor(reading.displayAQI), lineWidth: 1.5)
                                .frame(width: 32, height: 32)
                            Text("\(reading.displayAQI)")
                                .font(.system(.caption2, weight: .bold))
                                .foregroundStyle(aqiSwiftColor(reading.displayAQI))
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    /// Zoomed out past this, every category shares one grid so a block shows one badge, not six.
    private var isWideZoom: Bool { (visibleRegion?.span ?? currentRegion.span).latitudeDelta > 0.03 }

    @MapContentBuilder
    private var venueAnnotations: some MapContent {
        if isWideZoom {
            ForEach(mergedVenueClusters()) { cluster in
                if let item = cluster.single, let cat = venueCategory(of: item) {
                    Annotation(item.name ?? cat.label, coordinate: cluster.coordinate) {
                        venuePin(cat, item)
                    }
                } else {
                    Annotation(cluster.count >= 3 ? "\(cluster.count) places" : "", coordinate: cluster.coordinate) {
                        eventClusterPin(cluster.count, Color(.systemGray), cluster.coordinate)
                    }
                }
            }
        } else {
            perCategoryVenueAnnotations
        }
    }

    private func mergedVenueClusters() -> [MapCluster<MKMapItem>] {
        let span = visibleRegion?.span ?? currentRegion.span
        let all = VenueCategory.allCases.filter { selectedVenueCategories.contains($0) }.flatMap { venueResults[$0] ?? [] }
        return clusterByGrid(all, in: span, cellsAcross: 8) { $0.placemark.location?.coordinate }
    }

    private func venueCategory(of item: MKMapItem) -> VenueCategory? {
        VenueCategory.allCases.first { venueResults[$0]?.contains(where: { $0 === item }) == true }
    }

    @MapContentBuilder
    private var perCategoryVenueAnnotations: some MapContent {
        ForEach(VenueCategory.allCases, id: \.self) { cat in
            if selectedVenueCategories.contains(cat) {
                ForEach(venueClusters(for: cat)) { cluster in
                    if let item = cluster.single {
                        Annotation(item.name ?? cat.label, coordinate: cluster.coordinate) {
                            venuePin(cat, item)
                        }
                    } else {
                        Annotation("\(cluster.count) \(cat.label)", coordinate: cluster.coordinate) {
                            venueClusterPin(cat, cluster)
                        }
                    }
                }
            }
        }
    }

    /// Groups this category's pins by the current visible span. Nothing is filtered
    /// out, dense areas collapse into a count badge that zooms in on tap.
    private func venueClusters(for cat: VenueCategory) -> [MapCluster<MKMapItem>] {
        let span = visibleRegion?.span ?? currentRegion.span
        // Same cell size as the merged grid so pins keep their identity across the zoom crossover.
        return clusterByGrid(venueResults[cat] ?? [], in: span, cellsAcross: 8) { $0.placemark.location?.coordinate }
    }

    private func eventClusterPin(_ count: Int, _ tint: Color, _ coordinate: CLLocationCoordinate2D) -> some View {
        Button {
            Haptics.impact(.light)
            zoomInto(coordinate)
        } label: {
            Text("\(count)")
                .font(.caption.weight(.bold))
                .foregroundStyle(.white)
                .frame(minWidth: 26, minHeight: 26)
                .background(tint, in: Circle())
                .overlay(Circle().strokeBorder(.white.opacity(0.9), lineWidth: 1.5))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(count) nearby")
        .accessibilityHint("Zooms in")
    }

    /// Round badge for event pins, same shape as venue pins. No emoji.
    private func eventPin(_ symbol: String, _ tint: Color, label: String = "Event") -> some View {
        MapGlyph(symbol: symbol, tint: tint, size: 16)
            .accessibilityLabel(label)
    }

    private func venuePin(_ cat: VenueCategory, _ item: MKMapItem) -> some View {
        VenuePin(cat: cat, name: item.name ?? cat.label, selected: selectedVenue === item) {
            Haptics.impact(.light)
            selectedVenue = item
        }
    }

    private func venueClusterPin(_ cat: VenueCategory, _ cluster: MapCluster<MKMapItem>) -> some View {
        eventClusterPin(cluster.count, cat.tint, cluster.coordinate)
    }

    /// Halves the visible span around a cluster so a tap breaks it apart.
    private func zoomInto(_ coordinate: CLLocationCoordinate2D) {
        let span = visibleRegion?.span ?? currentRegion.span
        let next = MKCoordinateSpan(
            latitudeDelta: max(span.latitudeDelta / 2, 0.002),
            longitudeDelta: max(span.longitudeDelta / 2, 0.002)
        )
        withAnimation { mapPosition = .region(MKCoordinateRegion(center: coordinate, span: next)) }
    }

    // MARK: - Computed helpers

    // ponytail: the local-events feed pads itself with static OSM places
    // (schools, parks, cemeteries). At town-level zoom they bury the real
    // events, so they only draw once the span is under ~2km.
    private static let staticPlaceCategories: Set<String> = ["education", "cemetery", "recreation", "place", "venue"]
    private var locatableLocalEvents: [LocalEvent] {
        let span = visibleRegion?.span ?? currentRegion.span
        let zoomedIn = span.latitudeDelta < 0.02
        return localEvents.filter {
            $0.coordinate != nil && (zoomedIn || !Self.staticPlaceCategories.contains($0.category ?? ""))
        }
    }

    private var totalEventCount: Int {
        earthquakes.count + flights.count + incidents.count + weatherAlerts.count
        + crimeIncidents.count + locatableLocalEvents.count
        + (trafficData?.incidents?.filter { !$0.isResolved }.count ?? 0) + wildfires.count + aqiReadings.count
    }

    private var allSourcesDisabled: Bool {
        !showEarthquakes && !showFlights && !showIncidents && !showWeatherAlerts
        && !showCrime && !showLocalEvents && !showTraffic && !showWildfires && !showAQI
    }

    // MARK: - Overlays

    @ViewBuilder
    private var errorOverlay: some View {
        if let error {
            HStack(spacing: 6) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                Text(error)
                    .font(.caption)
                    .lineLimit(2)
                Spacer(minLength: 4)
                Button("Retry") {
                    if let region = locationManager.region {
                        Task { await loadData(region: region) }
                    }
                }
                .font(.caption.weight(.semibold))
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .liquidGlass(in: Capsule(), fallback: .ultraThinMaterial)
            .padding(.horizontal)
            .padding(.top, 60)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }

    @ViewBuilder
    private var statusOverlay: some View {
        if isOffline {
            HStack(spacing: 6) {
                Image(systemName: "wifi.slash")
                    .foregroundStyle(.secondary)
                Text("Offline -- showing cached data")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .liquidGlass(in: Capsule(), fallback: .ultraThinMaterial)
            .padding(.bottom, 100)
        } else if totalEventCount == 0 && allSourcesDisabled {
            Text("Enable data sources in Settings")
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .liquidGlass(in: Capsule(), fallback: .ultraThinMaterial)
                .padding(.bottom, 100)
        } else if totalEventCount > 0 && totalEventCount < 3 {
            Text("Quiet area -- \(totalEventCount) events found")
                .font(.caption2.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .liquidGlass(in: Capsule(), fallback: .ultraThinMaterial)
                .padding(.bottom, 100)
        } else if totalEventCount >= 3 {
            Text("\(totalEventCount) events nearby")
                .font(.caption2.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .liquidGlass(in: Capsule(), fallback: .ultraThinMaterial)
                .padding(.bottom, 100)
        }
    }

    // MARK: - Map

    @MapContentBuilder
    private var rainRadarAnnotation: some MapContent {
        if showRainRadar, !radarFrames.isEmpty {
            let center = radarCenter ?? (visibleRegion ?? currentRegion).center
            Annotation("Rain radar", coordinate: center, anchor: .center) {
                RainRadarLoop(frames: radarFrames, center: center, side: RainRadar.side(mapWidth: mapWidth, longitudeDelta: radarLonDelta > 0 ? radarLonDelta : (visibleRegion ?? currentRegion).span.longitudeDelta))
            }
            .annotationTitles(.hidden)
        }
    }

    private var mapView: some View {
        Map(position: $mapPosition) {
            rainRadarAnnotation
            StormContent(storms: storms)
            earthquakeAnnotations
            flightAnnotations
            incidentAnnotations
            weatherAnnotations
            crimeAnnotations
            localEventAnnotations
            wildfireAnnotations
            aqiAnnotations
            venueAnnotations
            if let place = selectedListedPlace, let coordinate = place.coordinate {
                Annotation(place.title, coordinate: coordinate) {
                    Image(systemName: "mappin.circle.fill")
                        .font(.title).foregroundStyle(.blue)
                }
            }
            UserAnnotation()
        }
        .mapStyle(activeMapStyle)
        .onMapCameraChange(frequency: .continuous) { context in
            guard showRainRadar else { return }
            radarLonDelta = context.region.span.longitudeDelta
            if RainRadar.needsRecentre(radarCenter, for: context.region.center) { radarCenter = context.region.center }
        }
        .task(id: showStorms) {
            guard showStorms else { storms = []; return }
            while !Task.isCancelled {
                if let latest = try? await EpiphanyAPI.shared.fetchStorms() { storms = latest }
                try? await Task.sleep(for: .seconds(1800))
            }
        }
        .task(id: showRainRadar) {
            while showRainRadar, !Task.isCancelled {
                radarFrames = await RainRadar.frames()
                try? await Task.sleep(for: .seconds(600))
            }
        }
        .overlay(alignment: .top) {
            if showWeatherAlerts, let here = WeatherAlert.here(weatherAlerts, at: (visibleRegion ?? currentRegion).center) {
                WarningBanner(alert: here).padding(.top, 164).allowsHitTesting(false)
            }
        }
        .overlay(alignment: .bottomLeading) {
            if showRainRadar, !radarFrames.isEmpty { RadarClock(frames: radarFrames).padding(.leading, 12).padding(.bottom, 96) }
        }
        .background(GeometryReader { g in
            Color.clear.onAppear { mapWidth = g.size.width }.onChange(of: g.size.width) { _, w in mapWidth = w }
        })
        .onMapCameraChange(frequency: .onEnd) { context in
            let region = context.region
            visibleRegion = region
            loadTask?.cancel()
            loadTask = Task {
                try? await Task.sleep(for: .milliseconds(500))
                guard !Task.isCancelled else { return }
                guard !isOffline else { return }
                // A small pan at the same zoom keeps the loaded layers; only venues follow the view.
                if let last = lastLoadedRegion, isSmallMove(from: last, to: region) {
                    await refreshVenues()
                    return
                }
                await loadData(region: region)
                await refreshVenues()
            }
        }
        .venueDetail($selectedVenue)
        .sheet(isPresented: $showPlaces) {
            NearbyPlacesSheet(center: visibleRegion?.center ?? currentRegion.center) { place in
                guard let coordinate = place.coordinate else { return }
                selectedListedPlace = place
                withAnimation { mapPosition = .region(MKCoordinateRegion(
                    center: coordinate,
                    span: MKCoordinateSpan(latitudeDelta: 0.01, longitudeDelta: 0.01)
                )) }
            }
        }
        .overlay(alignment: .top) { errorOverlay }
        .overlay(alignment: .topLeading) { mapSearchBar }
        .overlay(alignment: .bottom) { statusOverlay }
        .overlay(alignment: .bottomTrailing) { currentLocationButton }
    }

    @ViewBuilder
    private var venueCategoryBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                filterMenu
                SavedPlacesMenu(events: nearbyEventCoordinates) { place in
                    withAnimation { mapPosition = .region(MKCoordinateRegion(center: place.coordinate, span: MKCoordinateSpan(latitudeDelta: 0.03, longitudeDelta: 0.03))) }
                }
                Button { showPlaces = true } label: {
                    Label("Places", systemImage: "list.bullet")
                        .mapChip()
                        .foregroundStyle(.primary)
                        .liquidGlass(in: Capsule(), interactive: false, fallback: .ultraThinMaterial)
                }
                .buttonStyle(.plain)
                ForEach(VenueCategory.allCases, id: \.self) { cat in
                    Button {
                        Haptics.impact(.light)
                        if selectedVenueCategories.contains(cat) {
                            selectedVenueCategories.remove(cat)
                            venueResults[cat] = nil
                        } else {
                            selectedVenueCategories.insert(cat)
                            Task { await searchVenues(cat) }
                        }
                    } label: {
                        // Apple Maps chips: glass when idle, the category colour only when on.
                        let on = selectedVenueCategories.contains(cat)
                        HStack(spacing: 5) {
                            if isSearchingVenues && on {
                                ProgressView().controlSize(.mini).tint(.white)
                            } else {
                                Text(MapEmoji.bySymbol[cat.icon] ?? "")
                                    .font(.caption)
                            }
                            Text(cat.label)
                                .foregroundStyle(on ? .white : .primary)
                        }
                        .mapChip()
                        .background {
                            if on {
                                Capsule().fill(cat.tint)
                            } else {
                                Color.clear.liquidGlass(in: Capsule(), interactive: false, fallback: .ultraThinMaterial)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 12)
        }
    }

    @ViewBuilder
    /// How far back the map looks, first in the chip row so it's found (Citizen-style). Layers are in Settings.
    private var filterMenu: some View {
        Menu {
            Picker("Time", selection: $mapWindowHours) {
                ForEach(MapWindow.choices, id: \.hours) { Text($0.label).tag($0.hours) }
            }
        } label: {
            Label(MapWindow.shortLabel(mapWindowHours), systemImage: "line.3.horizontal.decrease")
                .mapChip()
                .foregroundStyle(mapWindowHours == 0 ? Color.primary : Color.accentColor)
                .liquidGlass(in: Capsule(), interactive: false, fallback: .ultraThinMaterial)
        }
        .accessibilityLabel("Map filter")
    }

    @ViewBuilder
    private var currentLocationButton: some View {
        Button {
            Haptics.impact(.light)
            if locationManager.retryAfterFallback() { return }
            if let region = locationManager.region {
                // Cycle 3 zoom levels: region -> city -> street
                let spans: [Double] = [2.0, 0.2, 0.02]
                let span = spans[locationZoomLevel % spans.count]
                locationZoomLevel += 1
                withAnimation {
                    mapPosition = .region(MKCoordinateRegion(
                        center: region.center,
                        span: MKCoordinateSpan(latitudeDelta: span, longitudeDelta: span)))
                }
            } else {
                withAnimation { mapPosition = .userLocation(fallback: .automatic) }
            }
        } label: {
            Image(systemName: "location.fill").accessibilityLabel("Current location")
                .font(.body.weight(.medium))
                .foregroundStyle(Color.accentColor)
                .frame(width: MapControl.height, height: MapControl.height)
                .contentShape(Circle())
                .liquidGlass(in: Circle(), fallback: .ultraThinMaterial)
        }
        .accessibilityValue(locationManager.placeName ?? "")
        .padding(.trailing, 12)
        .padding(.bottom, 120)
    }

    private var mapPlaceholder: some View {
        Palette.bg
    }

    private func sfPin(_ systemName: String, color: Color = .white) -> some View {
        Image(systemName: systemName)
            .font(.title2)
            .foregroundStyle(color)
            .opacity(0.95)
    }

    // MARK: - Network monitor

    private func startNetworkMonitor() {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { path in
            Task { @MainActor in
                let offline = path.status != .satisfied
                if isOffline != offline {
                    withAnimation(.easeInOut) {
                        isOffline = offline
                    }
                }
            }
        }
        monitor.start(queue: DispatchQueue(label: "network-monitor"))
        networkMonitor = monitor
    }

    // MARK: - Venue search

    private func searchVenues(_ category: VenueCategory) async {
        isSearchingVenues = true
        defer { isSearchingVenues = false }
        let request = MKLocalSearch.Request()
        // Search the visible map region, not the GPS region -- panning to a new
        // city must surface that city's venues, not home's.
        request.region = visibleRegion ?? currentRegion
        request.pointOfInterestFilter = MKPointOfInterestFilter(including: [category.poiCategory])
        request.resultTypes = .pointOfInterest
        if let response = try? await MKLocalSearch(request: request).start() {
            venueResults[category] = response.mapItems
        }
    }

    private func refreshVenues() async {
        for cat in VenueCategory.allCases where selectedVenueCategories.contains(cat) {
            await searchVenues(cat)
        }
    }

    // MARK: - Data loading (incremental, per-source Tasks)

    /// Under a quarter of the view moved and the zoom stayed within 2x.
    private func isSmallMove(from old: MKCoordinateRegion, to new: MKCoordinateRegion) -> Bool {
        let zoom = new.span.latitudeDelta / max(old.span.latitudeDelta, 1e-9)
        guard zoom > 0.5, zoom < 2 else { return false }
        return abs(new.center.latitude - old.center.latitude) < old.span.latitudeDelta * 0.25
            && abs(new.center.longitude - old.center.longitude) < old.span.longitudeDelta * 0.25
    }

    private func loadData(region: MKCoordinateRegion) async {
        error = nil
        flightStatusMessage = nil
        isLoadingData = true

        let regionId = UUID()
        loadRegionId = regionId
        lastLoadedRegion = region

        let center = region.center
        let span = region.span
        let lamin = center.latitude - span.latitudeDelta / 2
        let lamax = center.latitude + span.latitudeDelta / 2
        let lomin = center.longitude - span.longitudeDelta / 2
        let lomax = center.longitude + span.longitudeDelta / 2
        // /api/flights (unlike incidents/traffic) rejects a bbox wider than 2 deg
        // lat/lon with a 400, so it gets its own box clamped around the centre.
        let flightLatHalf = min(span.latitudeDelta / 2, 1.0)
        let flightLonHalf = min(span.longitudeDelta / 2, 1.0)
        let flightLamin = center.latitude - flightLatHalf
        let flightLamax = center.latitude + flightLatHalf
        let flightLomin = center.longitude - flightLonHalf
        let flightLomax = center.longitude + flightLonHalf

        let completion = LoadCompletion(total: 9)

        // Each source loads independently and applies state as soon as it arrives.
        // No source blocks another.

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showEarthquakes else { earthquakes = []; return }
            let r = await loadSection(label: "Earthquakes") { try await EpiphanyAPI.shared.fetchEarthquakes(lat: center.latitude, lon: center.longitude) }
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { earthquakes = r.value }
            if let e = r.error { await completion.addError(e) }
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showFlights else { flights = []; return }
            let r = await loadFlights(lamin: flightLamin, lomin: flightLomin, lamax: flightLamax, lomax: flightLomax)
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { withAnimation(.easeInOut(duration: 2)) { flights = r.value } } // slide over to the new fix
            flightStatusMessage = r.error
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showIncidents else { incidents = []; return }
            let r = await loadSection(label: "Incidents") { try await EpiphanyAPI.shared.fetchIncidents(lat: center.latitude, lon: center.longitude, lamin: lamin, lomin: lomin, lamax: lamax, lomax: lomax) }
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { incidents = r.value.filter { !Incident.isLowSignal($0.title) } }
            if let e = r.error { await completion.addError(e) }
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showWeatherAlerts else { weatherAlerts = []; return }
            let r = await loadSection(label: "Weather") { try await EpiphanyAPI.shared.fetchWeatherAlerts(lat: center.latitude, lon: center.longitude) }
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { weatherAlerts = r.value }
            if let e = r.error { await completion.addError(e) }
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showCrime else { crimeIncidents = []; return }
            let r = await loadSection(label: "Crime") { try await EpiphanyAPI.shared.fetchCrime(lat: center.latitude, lon: center.longitude) }
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { crimeIncidents = r.value }
            if let e = r.error { await completion.addError(e) }
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showLocalEvents else { localEvents = []; return }
            let r = await loadSection(label: "Local Events") { try await EpiphanyAPI.shared.fetchLocalEvents(lat: center.latitude, lon: center.longitude) }
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { localEvents = r.value }
            if let e = r.error { await completion.addError(e) }
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showTraffic else { trafficData = nil; return }
            let result = try? await EpiphanyAPI.shared.fetchTraffic(lat: center.latitude, lon: center.longitude, lamin: lamin, lomin: lomin, lamax: lamax, lomax: lomax)
            guard loadRegionId == regionId else { return }
            trafficData = result
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showWildfires else { wildfires = []; return }
            let r = await loadSection(label: "Wildfires") { try await EpiphanyAPI.shared.fetchWildfires(lat: center.latitude, lon: center.longitude) }
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { wildfires = r.value }
            if let e = r.error { await completion.addError(e) }
        }

        Task { @MainActor in
            defer { Task { await completion.done() } }
            guard showAQI else { aqiReadings = []; return }
            let r = await loadSection(label: "AQI") { try await EpiphanyAPI.shared.fetchAQI(lat: center.latitude, lon: center.longitude) }
            guard loadRegionId == regionId else { return }
            if r.error == nil || !r.value.isEmpty { aqiReadings = r.value }
            if let e = r.error { await completion.addError(e) }
        }

        // Wait for all sources, then finalize
        await completion.waitForAll()

        // Auto-widen: if results are sparse, expand search area and re-fetch sparse sources
        // The first load around you looks further, and planes don't count, so the map can zoom out to real events.
        let currentTotal = fitRegion == nil ? totalEventCount : eventCoordinates.count
        let currentSpan = span.latitudeDelta
        if currentTotal < 5 && currentSpan < 0.5 {
            let wideFactor = fitRegion == nil ? 3.0 : max(3.0, 1.4 / max(span.latitudeDelta, span.longitudeDelta))
            let wideLamin = center.latitude - (span.latitudeDelta * wideFactor / 2)
            let wideLamax = center.latitude + (span.latitudeDelta * wideFactor / 2)
            let wideLomin = center.longitude - (span.longitudeDelta * wideFactor / 2)
            let wideLomax = center.longitude + (span.longitudeDelta * wideFactor / 2)
            let centerLat = center.latitude
            let centerLon = center.longitude

            let needIncidents = showIncidents && incidents.count < 3
            let needCrime = showCrime && crimeIncidents.isEmpty
            let needEvents = showLocalEvents && localEvents.count < 3
            let currentIncidents = incidents
            let currentCrime = crimeIncidents
            let currentLocal = localEvents

            if needIncidents {
                let r = await loadSection(label: "Incidents") {
                    try await EpiphanyAPI.shared.fetchIncidents(lat: centerLat, lon: centerLon, lamin: wideLamin, lomin: wideLomin, lamax: wideLamax, lomax: wideLomax)
                }
                guard loadRegionId == regionId else { isLoadingData = false; return }
                if r.value.count > currentIncidents.count { incidents = r.value.filter { !Incident.isLowSignal($0.title) } }
            }
            if needCrime {
                let r = await loadSection(label: "Crime") {
                    try await EpiphanyAPI.shared.fetchCrime(lat: centerLat, lon: centerLon)
                }
                guard loadRegionId == regionId else { isLoadingData = false; return }
                if r.value.count > currentCrime.count { crimeIncidents = r.value }
            }
            if needEvents {
                let r = await loadSection(label: "Local Events") {
                    try await EpiphanyAPI.shared.fetchLocalEvents(lat: centerLat, lon: centerLon)
                }
                guard loadRegionId == regionId else { isLoadingData = false; return }
                if r.value.count > currentLocal.count { localEvents = r.value }
            }
        }

        isLoadingData = false
        if loadRegionId == regionId { fitToEvents() }

        let failures = await completion.errors
        if !failures.isEmpty {
            withAnimation(.easeInOut) {
                error = failures.joined(separator: "  ")
            }
            Task {
                try? await Task.sleep(for: .seconds(5))
                withAnimation(.easeInOut) {
                    error = nil
                }
            }
        }

        throttledSaveSnapshot()
    }

    /// Things that happened, for picking a zoom: no planes, hospitals, schools or parks.
    private var eventCoordinates: [CLLocationCoordinate2D] {
        var out = activeIncidents.map(\.coordinate)
        out += crimeIncidents.filter { MapWindow.allows($0.timestamp, hours: mapWindowHours) }.map(\.coordinate)
        out += (trafficData?.incidents ?? []).compactMap(\.coordinate)
        out += localEvents.filter { $0.kind == "event" }.compactMap(\.coordinate)
        out += earthquakes.filter { MapWindow.allows($0.occurredAt, hours: mapWindowHours) }.map(\.coordinate)
        out += wildfires.map(\.coordinate)
        return out
    }

    /// Once, when the first load around you lands: zoom until enough events show. A map you already moved stays put.
    private func fitToEvents() {
        guard let home = fitRegion else { return }
        fitRegion = nil
        guard mapPosition.isStill(at: home), let fitted = regionShowingEvents(eventCoordinates, around: home) else { return }
        withAnimation { mapPosition = .region(fitted) }
    }

    private func loadFlights(
        lamin: Double,
        lomin: Double,
        lamax: Double,
        lomax: Double
    ) async -> (value: [Flight], error: String?) {
        do {
            let flights = try await EpiphanyAPI.shared.fetchFlights(
                lamin: lamin,
                lomin: lomin,
                lamax: lamax,
                lomax: lomax
            )
            return (flights, nil)
        } catch let apiError as APIError {
            if case .httpError(let code, _) = apiError, code == 502 {
                return ([], "Flights unavailable")
            }
            return ([], "Flights unavailable")
        } catch {
            return ([], "Flights unavailable")
        }
    }

    private func loadSection<T>(
        label: String,
        _ operation: () async throws -> T
    ) async -> (value: T, error: String?) where T: RangeReplaceableCollection {
        do {
            return (try await operation(), nil)
        } catch {
            return (.init(), "\(label) unavailable")
        }
    }

    // MARK: - Snapshot

    private func restoreSnapshot() {
        guard let data = UserDefaults.standard.data(forKey: snapshotKey),
              let snapshot = try? JSONDecoder().decode(SituationSnapshot.self, from: data)
        else {
            return
        }

        if let lat = snapshot.centerLatitude, let lon = snapshot.centerLongitude {
            let region = MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: lat, longitude: lon),
                span: MKCoordinateSpan(latitudeDelta: 0.08, longitudeDelta: 0.08)
            )
            mapPosition = .region(region)
        }

        earthquakes = snapshot.earthquakes
        flights = snapshot.flights
        incidents = snapshot.incidents
        weatherAlerts = snapshot.weatherAlerts
        crimeIncidents = snapshot.crimeIncidents ?? []
        localEvents = snapshot.localEvents ?? []
        flightStatusMessage = snapshot.flightStatusMessage
    }

    private func updateFlightPositions(seconds: TimeInterval) {
        withAnimation(.linear(duration: Flight.tick)) {
            flights = flights.map { flight in
                var updated = flight
                updated.advance(seconds: seconds)
                return updated
            }
        }
    }

    private func throttledSaveSnapshot() {
        let now = Date()
        guard now.timeIntervalSince(lastSnapshotSave) >= 5 else { return }
        lastSnapshotSave = now
        saveSnapshot()
    }

    private func saveSnapshot() {
        let center = currentRegion.center
        let snapshot = SituationSnapshot(
            centerLatitude: center.latitude,
            centerLongitude: center.longitude,
            earthquakes: earthquakes,
            flights: flights,
            incidents: incidents,
            weatherAlerts: weatherAlerts,
            crimeIncidents: crimeIncidents,
            localEvents: localEvents,
            flightStatusMessage: flightStatusMessage
        )

        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        UserDefaults.standard.set(data, forKey: snapshotKey)
    }

    private func needsMapFlyTo(to region: MKCoordinateRegion) -> Bool {
        guard let current = mapPosition.region else { return true }
        let dLat = abs(current.center.latitude - region.center.latitude)
        let dLon = abs(current.center.longitude - region.center.longitude)
        return dLat > 0.005 || dLon > 0.005
    }

    private var snapshotKey: String {
        "situation.snapshot.v2"
    }

    private var mapSearchBar: some View {
        VStack(alignment: .leading, spacing: 6) {
            searchField
            if !searchCompleter.results.isEmpty {
                searchSuggestions
            } else {
                // Filters live under the search field; at the bottom they sat
                // behind the floating tab bar.
                venueCategoryBar.padding(.horizontal, -12)
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 54)
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(.footnote, weight: .medium))
                .foregroundStyle(mapSearchError ? .red : .secondary)
            TextField("Search", text: $mapSearch)
                .textFieldStyle(.plain)
                .font(.subheadline)
                .foregroundStyle(.primary)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .focused($searchFocused)
                .onSubmit { searchFocused = false; Task { await geocodeAndFly() } }
                .toolbar {
                    ToolbarItemGroup(placement: .keyboard) {
                        Spacer()
                        Button("Done") { searchFocused = false }
                    }
                }
                .onChange(of: mapSearch) { _, query in
                    searchCompleter.update(query: query, region: visibleRegion ?? currentRegion)
                }
                .frame(maxWidth: .infinity)
            if !mapSearch.isEmpty {
                Button {
                    // Drop focus first so the field can't write the old text back as it resigns.
                    searchFocused = false
                    mapSearch = ""
                    searchCompleter.clear()
                } label: {
                    Image(systemName: "xmark.circle.fill").accessibilityLabel("Clear")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        // 14pt glyph, 44pt target: padded out for the hit shape, pulled back in so the bar keeps its height.
                        .padding(15).contentShape(Rectangle()).padding(-15)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: MapControl.height)
        // Clear glass alone vanished over busy map tiles, but a near-opaque black fill read as a dark slab
        // (Joshua, 2026-10-30). A lighter grey at about half opacity keeps the text readable and the map visible.
        .background(Capsule().fill(Color(.secondarySystemBackground).opacity(0.55)))
        // Not interactive glass: on this container it took the taps meant for the clear button inside.
        .liquidGlass(in: Capsule(), fallback: .ultraThinMaterial)
        .shadow(color: .black.opacity(0.25), radius: 8, y: 2)
    }

    private var searchSuggestions: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(searchCompleter.results.prefix(6).enumerated()), id: \.offset) { index, completion in
                Button {
                    Task { await flyTo(completion) }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "mappin.circle.fill").accessibilityLabel("Show on map")
                            .font(.title3)
                            .foregroundStyle(.white, .red)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(completion.title)
                                .font(.system(.subheadline, weight: .medium))
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                            if !completion.subtitle.isEmpty {
                                Text(completion.subtitle)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if index < min(searchCompleter.results.count, 6) - 1 {
                    Divider().padding(.leading, 42)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // Opaque adaptive surface: the old fixed near-black box put grey
        // subtitles on black in light mode. System colors keep both modes legible.
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20))
        .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
    }

    private func flyTo(_ completion: MKLocalSearchCompletion) async {
        searchFocused = false
        guard let coordinate = await searchCompleter.coordinate(for: completion) else {
            mapSearchError = true
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            mapSearchError = false
            return
        }
        let span = MKCoordinateSpan(latitudeDelta: 0.05, longitudeDelta: 0.05)
        withAnimation { mapPosition = .region(MKCoordinateRegion(center: coordinate, span: span)) }
        mapSearch = ""
        searchCompleter.clear()
    }

    private func geocodeAndFly() async {
        let q = mapSearch.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return }
        let geocoder = CLGeocoder()
        guard let placemark = try? await geocoder.geocodeAddressString(q).first,
              let loc = placemark.location else {
            mapSearchError = true
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            mapSearchError = false
            return
        }
        let span = MKCoordinateSpan(latitudeDelta: 0.5, longitudeDelta: 0.5)
        withAnimation { mapPosition = .region(MKCoordinateRegion(center: loc.coordinate, span: span)) }
        mapSearch = ""
        searchCompleter.clear()
    }

}

// MARK: - Load Completion Actor

private actor LoadCompletion {
    private let total: Int
    private var completed = 0
    private var _errors: [String] = []
    private var continuation: CheckedContinuation<Void, Never>?

    init(total: Int) {
        self.total = total
    }

    func done() {
        completed += 1
        if completed >= total {
            continuation?.resume()
            continuation = nil
        }
    }

    func addError(_ error: String) {
        _errors.append(error)
    }

    var errors: [String] { _errors }

    func waitForAll() async {
        if completed >= total { return }
        await withCheckedContinuation { cont in
            if completed >= total {
                cont.resume()
            } else {
                continuation = cont
            }
        }
    }
}

// MARK: - Location Manager

@MainActor
@Observable
private final class LocationManager: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    var region: MKCoordinateRegion?
    var placeName: String?
    var locationUpdateCount = 0
    private var hasResolved = false
    private var usedFallback = false
    private var retried = false

    /// The last real fix, or Langley (the web map's default) before there has ever been one.
    static var fallbackRegion: MKCoordinateRegion {
        MKCoordinateRegion(
            center: AlertWatcher.lastPlace ?? CLLocationCoordinate2D(latitude: 49.05, longitude: -122.66),
            span: MKCoordinateSpan(latitudeDelta: 0.08, longitudeDelta: 0.08)
        )
    }

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    func requestLocation() {
        // No prompt over the App Review image, nor in unit tests: they open this app too, and their prompt stayed on
        // screen and hid the paywall from the test after them (2026-12-24).
        if CommandLine.arguments.contains("UITEST_PAYWALL")
            || ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil { return applyFallback() }
        let status = manager.authorizationStatus
        switch status {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            manager.requestLocation()
        default:
            applyFallback()
        }
    }

    /// Ask again after a fallback, if location is allowed. Quiet leaves the map alone when this try fails too.
    @discardableResult
    func retryAfterFallback(quiet: Bool = false) -> Bool {
        let status = manager.authorizationStatus
        guard usedFallback, status == .authorizedWhenInUse || status == .authorizedAlways else { return false }
        if !quiet { hasResolved = false }
        manager.requestLocation()
        return true
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last else { return }
        AlertWatcher.savePlace(location.coordinate)
        Task { @MainActor in
            // A real fix always replaces the fallback, however late it is.
            guard !hasResolved || usedFallback else { return }
            hasResolved = true
            usedFallback = false
            let coord = location.coordinate
            region = MKCoordinateRegion(
                center: coord,
                span: MKCoordinateSpan(latitudeDelta: 0.08, longitudeDelta: 0.08)
            )
            locationUpdateCount += 1
            reverseGeocode(location)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in
            guard !hasResolved else { return }
            // "Location unknown" is often momentary, so ask once more before giving up.
            if !retried {
                retried = true
                self.manager.requestLocation()
                return
            }
            applyFallback()
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            switch status {
            case .authorizedWhenInUse, .authorizedAlways:
                if !hasResolved || usedFallback {
                    self.manager.requestLocation()
                }
            case .denied, .restricted:
                if !hasResolved {
                    applyFallback()
                }
            default:
                break
            }
        }
    }

    private func applyFallback() {
        hasResolved = true
        usedFallback = true
        region = Self.fallbackRegion
        if let last = AlertWatcher.lastPlace {
            reverseGeocode(CLLocation(latitude: last.latitude, longitude: last.longitude))
        } else {
            placeName = "Langley"
        }
        locationUpdateCount += 1
    }

    func reverseGeocode(_ location: CLLocation) {
        let geocoder = CLGeocoder()
        geocoder.reverseGeocodeLocation(location) { placemarks, _ in
            Task { @MainActor [weak self] in
                self?.placeName = placemarks?.first?.locality ?? "Current Location"
            }
        }
    }
}

// MARK: - Event Detail

private enum MapEventDetail: Identifiable {
    case earthquake(Earthquake)
    case flight(Flight)
    case incident(Incident)
    case weatherAlert(WeatherAlert)
    case crime(CrimeIncident)
    case localEvent(LocalEvent)
    case trafficIncident(TrafficData.TrafficIncident)
    case aqi(AQIReading)

    var id: String {
        switch self {
        case .earthquake(let quake):
            return "quake-\(quake.id)"
        case .flight(let flight):
            return "flight-\(flight.id)"
        case .incident(let incident):
            return "incident-\(incident.id)"
        case .weatherAlert(let alert):
            return "weather-\(alert.id)"
        case .crime(let crime):
            return "crime-\(crime.id)"
        case .localEvent(let event):
            return "local-\(event.id)"
        case .trafficIncident(let incident):
            return "traffic-\(incident.id)"
        case .aqi(let reading):
            return "aqi-\(reading.idValue)"
        }
    }
}

private struct SituationEventDetailView: View {
    let event: MapEventDetail
    @State private var scene: MKLookAroundScene?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let imageURL = eventImageURL {
                    AsyncImage(url: imageURL) { phase in
                        if let image = phase.image {
                            image.resizable().aspectRatio(contentMode: .fill)
                        } else if phase.error != nil {
                            Color.clear
                        } else {
                            ProgressView().frame(maxWidth: .infinity)
                        }
                    }
                    .frame(height: 160)
                    .frame(maxWidth: .infinity)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }

                HStack(spacing: 10) {
                    Image(systemName: eventIcon)
                        .font(.title2)
                        .foregroundStyle(eventColor)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(eventType)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(eventColor)
                            .textCase(.uppercase)
                        Text(title)
                            .font(.title3.weight(.bold))
                    }
                }

                if let subtitle {
                    Text(subtitle)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }

                if let coord = eventCoordinate {
                    DriveTimeLabel(item: MKMapItem(placemark: MKPlacemark(coordinate: coord)))
                }

                if let scene, eventImageURL == nil {
                    LookAroundPreview(initialScene: scene)
                        .frame(height: 160)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                }

                if case .flight(let flight) = event { FlightRouteCard(flight: flight) }

                VStack(spacing: 0) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                        HStack(alignment: .top) {
                            Text(row.label)
                                .font(.subheadline.weight(.semibold))
                                .frame(width: 92, alignment: .leading)
                            Text(row.value)
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 10)
                        Divider()
                    }
                }
                .padding(Spacing.smPlus)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 14))

                if let linkURL = eventURL {
                    Link(destination: linkURL) {
                        HStack {
                            Image(systemName: "safari")
                            Text("View More")
                                .font(.subheadline.weight(.semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                    }
                }

                // Mini map + Directions
                if let coord = eventCoordinate {
                    Map(initialPosition: .region(MKCoordinateRegion(
                        center: coord,
                        span: MKCoordinateSpan(latitudeDelta: 0.01, longitudeDelta: 0.01)
                    ))) {
                        Marker(title, coordinate: coord)
                            .tint(eventColor)
                    }
                    .frame(height: 140)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .disabled(true)

                    Button {
                        let mapItem = MKMapItem(placemark: MKPlacemark(coordinate: coord))
                        mapItem.name = title
                        mapItem.openInMaps(launchOptions: [
                            MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault,
                        ])
                    } label: {
                        HStack {
                            Image(systemName: "arrow.triangle.turn.up.right.diamond.fill")
                            Text("Directions")
                                .font(.subheadline.weight(.semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 12))
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        .navigationTitle("Details")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard let coord = eventCoordinate else { return }
            scene = try? await MKLookAroundSceneRequest(coordinate: coord).scene
        }
    }

    private var eventCoordinate: CLLocationCoordinate2D? {
        switch event {
        case .earthquake(let q): return q.coordinate
        case .flight: return nil  // directions to a moving airplane make no sense
        case .incident(let i): return i.coordinate
        case .weatherAlert(let a): return a.coordinate
        case .crime(let c): return c.coordinate
        case .localEvent(let e): return e.coordinate
        case .trafficIncident(let t): return t.coordinate
        case .aqi(let r): return r.coordinate
        }
    }

    private var eventType: String {
        switch event {
        case .earthquake: return "Earthquake"
        case .flight: return "Flight"
        case .incident(let i): return i.isInfrastructure ? i.title : "Incident"
        case .weatherAlert: return "Weather Alert"
        case .crime: return "Crime"
        case .localEvent(let e): return e.isPlace ? "Place" : "Event"
        case .trafficIncident: return "Traffic"
        case .aqi: return "Air Quality"
        }
    }

    private var eventIcon: String {
        switch event {
        case .earthquake: return "waveform.path.ecg"
        case .flight: return "airplane"
        case .incident: return "exclamationmark.triangle.fill"
        case .weatherAlert: return "cloud.bolt.fill"
        case .crime: return "shield.lefthalf.filled"
        case .localEvent(let e): return e.isPlace ? "mappin.circle.fill" : "calendar"
        case .trafficIncident: return "car.fill"
        case .aqi: return "aqi.medium"
        }
    }

    private var eventColor: Color {
        switch event {
        case .earthquake: return .orange
        case .flight: return Palette.appleBlue
        case .incident(let i): return i.severity == "critical" ? .red : .orange
        case .weatherAlert(let a): return a.severity == "severe" ? .red : .yellow
        case .crime: return .red
        case .localEvent: return Palette.appleBlue
        case .trafficIncident: return .orange
        case .aqi(let r): return aqiSwiftColor(r.displayAQI)
        }
    }

    private var eventURL: URL? {
        switch event {
        case .flight(let f):
            let cs = f.callsign.trimmingCharacters(in: .whitespaces)
            guard !cs.isEmpty else { return nil }
            return URL(string: "https://www.flightaware.com/live/flight/\(cs)")
        case .localEvent(let e):
            guard let urlStr = e.url else { return nil }
            return URL(string: urlStr)
        default:
            return nil
        }
    }

    private var eventImageURL: URL? {
        if case .localEvent(let e) = event, let img = e.imageUrl {
            return URL(string: img)
        }
        return nil
    }

    private var title: String {
        switch event {
        case .earthquake(let quake):
            if let place = quake.place {
                return "Magnitude \(String(format: "%.1f", quake.magnitude)) earthquake near \(place)"
            }
            return "Magnitude \(String(format: "%.1f", quake.magnitude)) earthquake"
        case .flight(let flight):
            var result = "Flight \(flight.callsign)"
            if let origin = flight.origin { result += " from \(origin)" }
            if let dest = flight.destination { result += " to \(dest)" }
            return result
        case .incident(let incident):
            return incident.title
        case .weatherAlert(let alert):
            return alert.title
        case .crime(let crime):
            return crime.title
        case .localEvent(let event):
            return event.title
        case .trafficIncident(let incident):
            return incident.title ?? "Traffic Incident"
        case .aqi(let r):
            return "AQI \(r.displayAQI) -- \(r.city ?? "Station")"
        }
    }

    private var subtitle: String? {
        switch event {
        case .earthquake(let quake):
            return quake.place
        case .flight(let flight):
            return flight.origin ?? flight.destination
        case .incident(let incident):
            return incident.summary ?? (incident.isInfrastructure ? incident.category.replacingOccurrences(of: "_", with: " ").capitalized : nil)
        case .weatherAlert(let alert):
            return alert.summary
        case .crime(let crime):
            return crime.category
        case .localEvent(let event):
            return event.eventDescription ?? event.venue ?? event.source
        case .trafficIncident(let incident):
            return incident.severity?.capitalized
        case .aqi(let r):
            return r.aqiLevel
        }
    }

    private var rows: [(label: String, value: String)] {
        switch event {
        case .earthquake(let quake):
            var result: [(label: String, value: String)] = [
                ("Magnitude", String(format: "%.1f", quake.magnitude)),
            ]
            if let depth = quake.depthKm { result.append(("Depth", String(format: "%.1f km", depth))) }
            result.append(("Latitude", String(format: "%.4f", quake.latitude)))
            result.append(("Longitude", String(format: "%.4f", quake.longitude)))
            if let age = quake.ageText ?? quake.occurredAt { result.append(("Time", age)) }
            return result
        case .flight(let flight):
            var result: [(label: String, value: String)] = []
            if let origin = flight.origin { result.append(("Origin", origin)) }
            if let dest = flight.destination { result.append(("Destination", dest)) }
            if let alt = flight.altitudeFeet { result.append(("Altitude", "\(alt) ft")) }
            if let spd = flight.velocityKnots { result.append(("Speed", "\(spd) kts")) }
            if let hdg = flight.headingDeg { result.append(("Heading", "\(hdg)\u{00B0}")) }
            result.append(("Latitude", String(format: "%.4f", flight.latitude)))
            result.append(("Longitude", String(format: "%.4f", flight.longitude)))
            result.append(("Status", flight.status ?? "Live"))
            return result
        case .incident(let incident):
            var result: [(label: String, value: String)] = [
                ("Severity", incident.severity.capitalized),
                ("Latitude", String(format: "%.4f", incident.latitude)),
                ("Longitude", String(format: "%.4f", incident.longitude)),
            ]
            if let reported = incident.reportedAt { result.append(("Reported", reported)) }
            if let summary = incident.summary { result.append(("Summary", summary)) }
            return result
        case .weatherAlert(let alert):
            var result: [(label: String, value: String)] = [
                ("Severity", alert.severity.capitalized),
            ]
            if let lat = alert.lat { result.append(("Latitude", String(format: "%.4f", lat))) }
            if let lon = alert.lon { result.append(("Longitude", String(format: "%.4f", lon))) }
            if let expires = alert.expiresAt { result.append(("Expires", expires)) }
            if let summary = alert.summary { result.append(("Details", summary)) }
            return result
        case .crime(let crime):
            var result: [(label: String, value: String)] = [
                ("Category", crime.category),
                ("Severity", crime.severity.capitalized),
                ("Latitude", String(format: "%.4f", crime.latitude)),
                ("Longitude", String(format: "%.4f", crime.longitude)),
            ]
            if let ts = crime.timestamp { result.append(("Time", ts)) }
            if let src = crime.source { result.append(("Source", src)) }
            return result
        case .localEvent(let event):
            var result: [(label: String, value: String)] = []
            // For places the venue is the same as the title, so skip the duplicate.
            if let venue = event.venue, !(event.isPlace && venue == event.title) {
                result.append((event.isPlace ? "Place" : "Venue", venue))
            }
            if let desc = event.eventDescription, !desc.isEmpty { result.append(("About", desc)) }
            if let date = event.date, !event.isPlace { result.append(("Date", date)) }
            if let source = event.source { result.append(("Source", source.capitalized)) }
            if let lat = event.latitude { result.append(("Latitude", String(format: "%.4f", lat))) }
            if let lon = event.longitude { result.append(("Longitude", String(format: "%.4f", lon))) }
            return result.isEmpty ? [("Info", "No details available")] : result
        case .trafficIncident(let incident):
            var result: [(label: String, value: String)] = []
            if let status = incident.status { result.append(("Status", status.capitalized)) }
            if let sev = incident.severity { result.append(("Severity", sev.capitalized)) }
            if let lat = incident.latitude { result.append(("Latitude", String(format: "%.4f", lat))) }
            if let lon = incident.longitude { result.append(("Longitude", String(format: "%.4f", lon))) }
            return result.isEmpty ? [("Info", "No details available")] : result
        case .aqi(let r):
            var result: [(label: String, value: String)] = [
                ("AQI", "\(r.displayAQI)"),
                ("Level", r.aqiLevel),
            ]
            if let param = r.parameter, let val = r.value, let unit = r.unit {
                result.append((param, "\(val) \(unit)"))
            }
            if let city = r.city { result.append(("Station", city)) }
            result.append(("Latitude", String(format: "%.4f", r.lat)))
            result.append(("Longitude", String(format: "%.4f", r.lon)))
            return result
        }
    }
}

// MARK: - Snapshot

private struct SituationSnapshot: Codable {
    let centerLatitude: Double?
    let centerLongitude: Double?
    let earthquakes: [Earthquake]
    let flights: [Flight]
    let incidents: [Incident]
    let weatherAlerts: [WeatherAlert]
    let crimeIncidents: [CrimeIncident]?
    let localEvents: [LocalEvent]?
    let flightStatusMessage: String?
}

extension MKMapItem: @retroactive Identifiable {}

private extension View {
    // Apple's own place card: hours, ratings, photos, price. No API key. Older OS keeps our sheet.
    @ViewBuilder
    func venueDetail(_ item: Binding<MKMapItem?>) -> some View {
        if #available(iOS 18, *) {
            sheet(item: item) { venue in
                PlaceCard(item: venue)
                    .presentationDetents([.large])
            }
        } else {
            sheet(item: item) { venue in
                VenueDetailSheet(item: venue)
                    .presentationDetents([.fraction(0.4), .medium])
            }
        }
    }
}

/// Venue pin: springs in when it appears and bounces up when selected. MapKit draws the name.
private struct VenuePin: View {
    let cat: VenueCategory
    let name: String
    let selected: Bool
    let action: () -> Void
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            MapGlyph(symbol: cat.icon, tint: cat.tint, selected: selected)
        }
        .buttonStyle(.plain)
        .scaleEffect(shown ? 1 : 0.2, anchor: .bottom)
        .opacity(shown ? 1 : 0)
        .animation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.6), value: shown)
        .animation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.55), value: selected)
        .onAppear { shown = true }
        .accessibilityLabel(name)
    }
}

/// Map items we build from our own pins carry no Apple place id, so the item request comes back empty.
/// Fall back to the nearest Look Around imagery at the coordinate.
@MainActor
private func lookAroundScene(for item: MKMapItem) async -> MKLookAroundScene? {
    if let scene = try? await MKLookAroundSceneRequest(mapItem: item).scene { return scene }
    return try? await MKLookAroundSceneRequest(coordinate: item.placemark.coordinate).scene
}

/// Look Around photo on top, Apple's own place card (hours, details, directions) below.
@available(iOS 18, *)
private struct PlaceCard: View {
    let item: MKMapItem
    @Environment(\.dismiss) private var dismiss
    @State private var scene: MKLookAroundScene?

    var body: some View {
        VStack(spacing: 0) {
            if let scene {
                LookAroundPreview(initialScene: scene)
                    .frame(height: 180)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding([.horizontal, .top], Spacing.lg)
            }
            DriveTimeLabel(item: item)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding([.horizontal, .top], Spacing.lg)
            AppleDetail(item: item) { dismiss() }
        }
        .task { scene = await lookAroundScene(for: item) }
    }
}

@available(iOS 18, *)
private struct AppleDetail: UIViewControllerRepresentable {
    let item: MKMapItem
    let onDone: () -> Void

    func makeUIViewController(context: Context) -> MKMapItemDetailViewController {
        let vc = MKMapItemDetailViewController(mapItem: item, displaysMap: false)
        vc.delegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: MKMapItemDetailViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    final class Coordinator: NSObject, MKMapItemDetailViewControllerDelegate {
        let onDone: () -> Void
        init(onDone: @escaping () -> Void) { self.onDone = onDone }
        func mapItemDetailViewControllerDidFinish(_ vc: MKMapItemDetailViewController) { onDone() }
    }
}

private struct VenueDetailSheet: View {
    let item: MKMapItem
    @Environment(\.dismiss) private var dismiss
    @State private var scene: MKLookAroundScene?
    @State private var loadingScene = true
    @State private var venueDetails: VenueDetails?

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    lookAroundPreview
                    HStack {
                        Text(item.name ?? "Place")
                            .font(.title3.weight(.semibold))
                        Spacer()
                        SavePlaceButton(name: item.name ?? "Place", coordinate: item.placemark.coordinate)
                        Button { dismiss() } label: {
                            Image(systemName: "xmark.circle.fill").accessibilityLabel("Clear")
                                .font(.title3)
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                    if let category = item.pointOfInterestCategory?.rawValue {
                        Text(category.replacingOccurrences(of: "MKPOICategory", with: ""))
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                    }
                    DriveTimeLabel(item: item)
                    if let address = item.placemark.title {
                        Label(address, systemImage: "mappin.and.ellipse")
                            .font(.subheadline)
                    }
                    if let phone = item.phoneNumber {
                        Label(phone, systemImage: "phone.fill")
                            .font(.subheadline)
                    }
                    if let url = item.url {
                        Link(destination: url) {
                            Label(url.host ?? "Website", systemImage: "globe")
                                .font(.subheadline)
                        }
                    }
                    venueReviewsSection
                }
                .padding(Spacing.lg)
            }
            Button {
                item.openInMaps(launchOptions: [
                    MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault,
                ])
            } label: {
                Label("Get Directions", systemImage: "arrow.triangle.turn.up.right.circle.fill")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
            }
            .buttonStyle(.borderedProminent)
            .padding(Spacing.lg)
        }
        .task {
            // Native Apple imagery, no API key. Nil in areas without coverage.
            scene = await lookAroundScene(for: item)
            loadingScene = false
        }
        .task {
            guard let name = item.name else { return }
            let coord = item.placemark.coordinate
            let details = try? await EpiphanyAPI.shared.fetchVenueDetails(
                name: name, lat: coord.latitude, lon: coord.longitude
            )
            if let details, details.available { venueDetails = details }
        }
    }

    @ViewBuilder
    private var venueReviewsSection: some View {
        if let details = venueDetails {
            if !details.photos.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(details.photos.prefix(5), id: \.self) { photoUrl in
                            AsyncImage(url: URL(string: photoUrl)) { image in
                                image.resizable().aspectRatio(contentMode: .fill)
                            } placeholder: {
                                Rectangle().fill(.ultraThinMaterial)
                            }
                            .frame(width: 120, height: 90)
                            .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                    }
                }
            }
            if let rating = details.rating {
                HStack(spacing: 4) {
                    Image(systemName: "star.fill").foregroundStyle(.yellow)
                    Text(String(format: "%.1f", rating)).font(.subheadline.weight(.semibold))
                    Text("(\(details.reviewCount) reviews)").font(.caption).foregroundStyle(.secondary)
                }
            }
            if let isOpenNow = details.isOpenNow {
                Text(isOpenNow ? "Open now" : "Closed")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(isOpenNow ? .green : .red)
            }
            ForEach(details.reviews) { review in
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(review.user).font(.caption.weight(.semibold))
                        Spacer()
                        Text(String(repeating: "★", count: review.rating))
                            .font(.caption2)
                            .foregroundStyle(.yellow)
                    }
                    Text(review.text).font(.caption).foregroundStyle(.secondary).lineLimit(3)
                }
                .padding(.vertical, 2)
            }
            if let yelpUrl = details.yelpUrl, let url = URL(string: yelpUrl) {
                Link("Reviews on Yelp", destination: url)
                    .font(.caption)
            }
        }
    }

    @ViewBuilder
    private var lookAroundPreview: some View {
        if let scene {
            LookAroundPreview(initialScene: scene)
                .frame(height: 160)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else if loadingScene {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(.ultraThinMaterial)
                .frame(height: 160)
                .overlay { ProgressView() }
        }
    }
}
