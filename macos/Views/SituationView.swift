import MapKit
import SwiftUI

private enum MapLayerStyle: String, CaseIterable {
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
    @Environment(AppState.self) private var appState

    private static let defaultRegion = MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: 49.1044, longitude: -122.6605),
        span: MKCoordinateSpan(latitudeDelta: 0.08, longitudeDelta: 0.08)
    )

    @StateObject private var locationManager = LocationManager()
    @State private var mapPosition = MapCameraPosition.region(
        SituationView.defaultRegion
    )
    @State private var visibleRegion = SituationView.defaultRegion

    @State private var earthquakes: [Earthquake] = []
    @State private var flights: [Flight] = []
    @State private var lastFlightTick = Date()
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
    @State private var selectedEvent: MapEventDetail?
    @State private var loadTask: Task<Void, Never>?
    @State private var settleTask: Task<Void, Never>?
    @State private var lastLoadedRegion: MKCoordinateRegion?
    /// Where the map went for your location, held until it has zoomed to fit the events there.
    @State private var fitRegion: MKCoordinateRegion?
    @State private var hasLocated = false

    @AppStorage("situation.mapLayer") private var mapLayerRaw = MapLayerStyle.standard.rawValue
    @AppStorage("mapWindowHours") private var mapWindowHours = 0
    // Same keys AppState reads, so the filter menu redraws the map when a switch flips.
    @AppStorage("settings.situation.incidents") private var showIncidents = true
    @AppStorage("settings.situation.crime") private var showCrime = true
    @AppStorage("settings.situation.traffic") private var showTraffic = true
    @AppStorage("settings.situation.localEvents") private var showLocalEvents = true
    @AppStorage("settings.situation.flights") private var showFlights = true
    @AppStorage("flights.hidden") private var hiddenFlightKinds = ""
    @AppStorage("showRainRadar") private var showRainRadar = false
    @AppStorage("showStorms") private var showStorms = true
    @State private var storms: [Storm] = []
    @State private var radarFrames: [RainRadar.Frame] = []
    @State private var radarCenter: CLLocationCoordinate2D?
    @State private var radarLonDelta: Double = 0
    @State private var mapWidth: CGFloat = 0
    @AppStorage("settings.situation.weather") private var showWeather = true
    @AppStorage("settings.situation.earthquakes") private var showEarthquakes = true
    @AppStorage("settings.situation.wildfires") private var showWildfires = true
    @State private var selectedVenueCategory: VenueCategory?
    @State private var venueResults: [MKMapItem] = []
    @State private var selectedVenue: MKMapItem?
    @State private var showPlaces = false
    @State private var selectedListedPlace: LocalEvent?
    @State private var isSearchingVenues = false
    @State private var mapSearch = ""
    @State private var mapSearchError = false
    @State private var searchCompleter = MapSearchCompleter()
    @State private var locationZoomLevel = 0

    private var activeMapStyle: MapStyle {
        MapLayerStyle(rawValue: mapLayerRaw)?.mapStyle ?? .hybrid(elevation: .realistic)
    }

    var body: some View {
        mapView
        .onReceive(Timer.publish(every: Flight.tick, on: .main, in: .common).autoconnect()) { now in
            let elapsed = min(now.timeIntervalSince(lastFlightTick), 1)
            lastFlightTick = now
            guard appState.situationFlightsEnabled, !flights.isEmpty, !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
            withAnimation(.linear(duration: Flight.tick)) {
                flights = flights.map { flight in
                    var updated = flight
                    updated.advance(seconds: elapsed)
                    return updated
                }
            }
        }
        // Live layers go stale; reload the visible area every 5 minutes while the map is open, as on iOS.
        .onReceive(Timer.publish(every: 300, on: .main, in: .common).autoconnect()) { _ in
            guard hasLoaded, !ProcessInfo.processInfo.isLowPowerModeEnabled else { return }
            reload(visibleRegion)
        }
        .onAppear {
            guard !hasLoaded else { return }
            hasLoaded = true
            restoreSnapshot()
            locationManager.requestLocation()
            reload(visibleRegion)
        }
        .onChange(of: locationManager.currentLocation) { _, location in
            guard let location else { return }
            let firstFix = !hasLocated
            hasLocated = true
            let nearCached = abs(location.coordinate.latitude - visibleRegion.center.latitude) < 0.005
                && abs(location.coordinate.longitude - visibleRegion.center.longitude) < 0.005
            if nearCached {
                // Already there from last time: keep the view, but still fit it to today's events.
                if firstFix { fitRegion = mapPosition.region; reload(visibleRegion) }
                return
            }
            let region = MKCoordinateRegion(
                center: location.coordinate,
                span: MKCoordinateSpan(latitudeDelta: 1.4, longitudeDelta: 1.4)
            )
            visibleRegion = region
            mapPosition = .region(region)
            if firstFix { fitRegion = region }
            reload(region)
        }
        .onMapCameraChange(frequency: .onEnd) { context in
            let region = context.region
            visibleRegion = region
            // Only the wait is cancelled here. Cancelling a running load on every nudge left the map
            // empty: the area already counted as loaded, so nothing asked for it again.
            settleTask?.cancel()
            settleTask = Task {
                try? await Task.sleep(for: .milliseconds(500))
                guard !Task.isCancelled else { return }
                if let category = selectedVenueCategory { Task { await searchVenues(category) } }
                // A small pan at the same zoom keeps the loaded layers, as on iOS.
                if let last = lastLoadedRegion, isSmallMove(from: last, to: region) { return }
                reload(region)
            }
        }
        .sheet(item: $selectedEvent) { event in
            SituationEventDetailView(event: event)
                .frame(minWidth: 400, minHeight: 300)
                .dismissOnClickOutside()
        }
        .onChange(of: appState.situationEarthquakesEnabled) { _, _ in
            reload(visibleRegion)
        }
        .onChange(of: appState.situationFlightsEnabled) { _, _ in
            reload(visibleRegion)
        }
        .onChange(of: appState.situationIncidentsEnabled) { _, _ in
            reload(visibleRegion)
        }
        .onChange(of: appState.situationWeatherEnabled) { _, _ in
            reload(visibleRegion)
        }
        .onChange(of: appState.situationCrimeEnabled) { _, _ in
            reload(visibleRegion)
        }
        .onChange(of: appState.situationLocalEventsEnabled) { _, _ in
            reload(visibleRegion)
        }
        .onChange(of: appState.situationTrafficEnabled) { _, _ in
            reload(visibleRegion)
        }
        .onChange(of: appState.situationWildfiresEnabled) { _, _ in
            reload(visibleRegion)
        }
    }

    @MapContentBuilder
    private var rainRadarAnnotation: some MapContent {
        if showRainRadar, !radarFrames.isEmpty {
            let center = radarCenter ?? visibleRegion.center
            Annotation("Rain radar", coordinate: center, anchor: .center) {
                RainRadarLoop(frames: radarFrames, center: center, side: RainRadar.side(mapWidth: mapWidth, longitudeDelta: radarLonDelta > 0 ? radarLonDelta : visibleRegion.span.longitudeDelta))
            }
            .annotationTitles(.hidden)
        }
    }

    private var mapView: some View {
        Map(position: $mapPosition) {
            rainRadarAnnotation
            StormContent(storms: storms)
            if let currentLocation = locationManager.currentLocation {
                Annotation("Current Location", coordinate: currentLocation.coordinate) {
                    mapPin(
                        color: Palette.dangerRed,
                        symbol: "location.fill",
                        size: 25,
                        padding: 0
                    )
                }
            }

            ForEach(appState.situationEarthquakesEnabled ? earthquakes.filter { MapWindow.allows($0.occurredAt, hours: mapWindowHours) } : []) { quake in
                Annotation(quake.title, coordinate: quake.coordinate) {
                    Button {
                        selectedEvent = .earthquake(quake)
                    } label: {
                        mapPin(color: .red, symbol: "waveform.path.ecg", size: 15)
                    }
                    .buttonStyle(.plain)
                }
            }

            if appState.situationWeatherEnabled {
                ForEach(weatherAlerts) { alert in
                    ForEach(Array(alert.polygons.enumerated()), id: \.offset) { _, ring in
                        MapPolygon(coordinates: ring)
                            .foregroundStyle(alert.fill.opacity(0.18))
                            .stroke(alert.fill.opacity(0.7), lineWidth: 1.5)
                    }
                }
            }

            ForEach(appState.situationFlightsEnabled ? flights.filter { FlightKind.isShown($0, hidden: hiddenFlightKinds) } : []) { flight in
                Annotation(flight.callsign, coordinate: flight.coordinate) {
                    Button {
                        selectedEvent = .flight(flight)
                    } label: {
                        FlightGlyph(headingDeg: flight.headingDeg, size: 15)
                    }
                    .buttonStyle(.plain)
                }
            }

            // Road incidents and traffic share one grid, like iOS: a busy block is one badge.
            ForEach(clusterByGrid(roadEvents, in: visibleRegion.span, cellsAcross: 8) { $0.coordinate }) { cluster in
                if let event = cluster.single {
                    switch event {
                    case .incident(let incident):
                        Annotation(incident.title, coordinate: cluster.coordinate) {
                            Button { selectedEvent = .incident(incident) } label: {
                                mapPin(color: Palette.mapBlue, symbol: "cone.fill", size: incident.isInfrastructure ? 10 : 15)
                            }
                            .buttonStyle(.plain)
                        }
                    case .traffic(let incident):
                        Annotation(incident.title ?? "Traffic", coordinate: cluster.coordinate) {
                            Button { selectedEvent = .trafficIncident(incident) } label: {
                                mapPin(color: incident.isResolved ? .green : Palette.warningAmber, symbol: incident.isResolved ? "checkmark" : "car.fill", size: 15)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                } else {
                    Annotation(cluster.count >= 3 ? "\(cluster.count) on the road" : "", coordinate: cluster.coordinate) {
                        countBadge(cluster.count, tint: Palette.warningAmber, coordinate: cluster.coordinate)
                    }
                }
            }

            // Weather alerts have no coordinates -- displayed as overlay text, not map pins

            ForEach(appState.situationCrimeEnabled ? crimeIncidents.filter { MapWindow.allows($0.timestamp, hours: mapWindowHours) } : []) { crime in
                Annotation(crime.title, coordinate: crime.coordinate) {
                    Button {
                        selectedEvent = .crime(crime)
                    } label: {
                        mapPin(color: Palette.dangerRed, symbol: "light.beacon.max.fill", size: 15)
                    }
                    .buttonStyle(.plain)
                }
            }

            ForEach(clusterByGrid(localEventAnnotations, in: visibleRegion.span, cellsAcross: 8) { $0.coordinate }) { cluster in
                if let event = cluster.single {
                    Annotation(event.title, coordinate: cluster.coordinate) {
                        Button { selectedEvent = .localEvent(event) } label: {
                            mapPin(color: Palette.slate, symbol: localEventSymbol(event), size: 15)
                        }
                        .buttonStyle(.plain)
                    }
                } else {
                    Annotation("", coordinate: cluster.coordinate) {
                        countBadge(cluster.count, tint: Palette.slate, coordinate: cluster.coordinate)
                            .accessibilityLabel("\(cluster.count) events")
                    }
                }
            }

            if appState.situationWildfiresEnabled {
                ForEach(wildfires) { fire in
                    Annotation("Wildfire", coordinate: CLLocationCoordinate2D(latitude: fire.lat, longitude: fire.lon)) {
                        Image(systemName: "flame.fill")
                            .font(.callout)
                            .foregroundStyle(Palette.dangerRed)
                    }
                }
            }

            ForEach(aqiReadings.prefix(10)) { reading in
                Annotation("AQI \(reading.displayAQI)", coordinate: reading.coordinate) {
                    Button {
                        selectedEvent = .aqi(reading)
                    } label: {
                        ZStack {
                            Circle()
                                .fill(aqiColor(reading.displayAQI).opacity(0.15))
                                .frame(width: 28, height: 28)
                            Circle()
                                .strokeBorder(aqiColor(reading.displayAQI), lineWidth: 1.5)
                                .frame(width: 28, height: 28)
                            Text("\(reading.displayAQI)")
                                .font(.system(size: 8, weight: .bold))
                                .foregroundStyle(aqiColor(reading.displayAQI))
                        }
                    }
                    .buttonStyle(.plain)
                }
            }

            if let cat = selectedVenueCategory {
                ForEach(venueClusters) { cluster in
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
            if let place = selectedListedPlace, let coordinate = place.coordinate {
                Annotation(place.title, coordinate: coordinate) {
                    Image(systemName: "mappin.circle.fill")
                        .font(.title).foregroundStyle(.blue)
                }
            }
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
            if appState.situationWeatherEnabled, let here = WeatherAlert.here(weatherAlerts, at: visibleRegion.center) {
                WarningBanner(alert: here).padding(.top, 68).allowsHitTesting(false)
            }
        }
        .overlay(alignment: .bottomLeading) {
            if showRainRadar, !radarFrames.isEmpty { RadarClock(frames: radarFrames).padding(.leading, 12).padding(.bottom, 96) }
        }
        .background(GeometryReader { g in
            // Stored once the width settles: writing it on every resize frame redrew the whole map and its pins.
            Color.clear.task(id: g.size.width) {
                let width = g.size.width
                if mapWidth > 0 { try? await Task.sleep(for: .milliseconds(200)) }
                guard !Task.isCancelled else { return }
                mapWidth = width
            }
        })
        .overlay(alignment: .topLeading) { mapSearchBar }
        .overlay(alignment: .bottomTrailing) {
            VStack(spacing: 10) {
                currentLocationButton
                layerPickerButton
            }
            .padding(.trailing, 12)
            .padding(.bottom, 76)
        }
        .venueDetail($selectedVenue)
        .sheet(isPresented: $showPlaces) {
            NearbyPlacesSheet(center: visibleRegion.center) { place in
                guard let coordinate = place.coordinate else { return }
                selectedListedPlace = place
                withAnimation { mapPosition = .region(MKCoordinateRegion(
                    center: coordinate,
                    span: MKCoordinateSpan(latitudeDelta: 0.01, longitudeDelta: 0.01)
                )) }
            }
            .frame(minWidth: 420, minHeight: 500)
            .dismissOnClickOutside()
        }
    }

    /// Groups the visible venue pins by the current span. Nothing is filtered out ,
    /// dense areas collapse into a count badge that zooms in on click.
    private var venueClusters: [MapCluster<MKMapItem>] {
        clusterByGrid(venueResults, in: visibleRegion.span) { $0.placemark.location?.coordinate }
    }

    private func venuePin(_ cat: VenueCategory, _ item: MKMapItem) -> some View {
        VenuePin(cat: cat, selected: selectedVenue === item) { selectedVenue = item }
    }

    private func venueClusterPin(_ cat: VenueCategory, _ cluster: MapCluster<MKMapItem>) -> some View {
        countBadge(cluster.count, tint: cat.tint, coordinate: cluster.coordinate)
    }

    private func countBadge(_ count: Int, tint: Color, coordinate: CLLocationCoordinate2D) -> some View {
        Button {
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
    }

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
        if appState.situationIncidentsEnabled {
            out += incidents.filter { !$0.isInfrastructure && MapWindow.allows($0.reportedAt, hours: mapWindowHours) }.prefix(25).map { .incident($0) }
            out += incidents.filter { $0.isInfrastructure }.prefix(15).map { .incident($0) }
        }
        out += trafficIncidentAnnotations.map { .traffic($0) }
        return out
    }

    /// Halves the visible span around a cluster so a click breaks it apart.
    private func zoomInto(_ coordinate: CLLocationCoordinate2D) {
        let span = visibleRegion.span
        let next = MKCoordinateSpan(
            latitudeDelta: max(span.latitudeDelta / 2, 0.002),
            longitudeDelta: max(span.longitudeDelta / 2, 0.002)
        )
        withAnimation { mapPosition = .region(MKCoordinateRegion(center: coordinate, span: next)) }
    }

    /// What shows on the map and how far back, first in the chip row so it's found.
    private var filterMenu: some View {
        Menu {
            Picker("Time", selection: $mapWindowHours) {
                ForEach(MapWindow.choices, id: \.hours) { Text($0.label).tag($0.hours) }
            }
            Section("Show") {
                Toggle("Incidents", isOn: $showIncidents)
                Toggle("Crime", isOn: $showCrime)
                Toggle("Traffic", isOn: $showTraffic)
                Toggle("Flights", isOn: $showFlights)
                Toggle("Weather", isOn: $showWeather)
                Toggle("Earthquakes", isOn: $showEarthquakes)
                Toggle("Wildfires", isOn: $showWildfires)
                Toggle("Local events", isOn: $showLocalEvents)
                Toggle("Rain radar", isOn: $showRainRadar)
                Toggle("Tropical storms", isOn: $showStorms)
            }
        } label: {
            Label(MapWindow.shortLabel(mapWindowHours), systemImage: "line.3.horizontal.decrease")
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 11).padding(.vertical, 7)
                .background(Color.black.opacity(0.7), in: Capsule())
                .foregroundStyle(mapWindowHours == 0 ? Color.white : Color.accentColor)
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .fixedSize()
        .accessibilityLabel("Map filter")
    }

    @ViewBuilder
    private var venueCategoryBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                filterMenu
                SavedPlacesMenu(events: incidents.map(\.coordinate) + crimeIncidents.map(\.coordinate)) { place in
                    withAnimation { mapPosition = .region(MKCoordinateRegion(center: place.coordinate, span: MKCoordinateSpan(latitudeDelta: 0.03, longitudeDelta: 0.03))) }
                }
                Button { showPlaces = true } label: {
                    Label("Places", systemImage: "list.bullet")
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 11).padding(.vertical, 7)
                        .background(Color.black.opacity(0.7), in: Capsule())
                        .foregroundStyle(.white)
                }
                .buttonStyle(.plain)
                ForEach(VenueCategory.allCases, id: \.self) { cat in
                    Button {
                        if selectedVenueCategory == cat {
                            selectedVenueCategory = nil
                            venueResults = []
                        } else {
                            selectedVenueCategory = cat
                            Task { await searchVenues(cat) }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            if isSearchingVenues && selectedVenueCategory == cat {
                                ProgressView().controlSize(.mini).tint(.white)
                            } else {
                                Text(MapEmoji.bySymbol[cat.icon] ?? "")
                                    .font(.caption)
                            }
                            Text(cat.label)
                                .font(.caption.weight(.semibold))
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(
                            selectedVenueCategory == cat ? cat.tint : Color.black.opacity(0.6),
                            in: Capsule()
                        )
                        .foregroundStyle(.white)
                        .overlay(
                            Capsule().stroke(
                                selectedVenueCategory == cat ? Color.clear : Color.white.opacity(0.15),
                                lineWidth: 1
                            )
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.trailing, 14)
        }
    }

    @ViewBuilder
    private var mapSearchBar: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                searchField
                venueCategoryBar
            }
            if !searchCompleter.results.isEmpty {
                searchSuggestions
            }
        }
        .padding(.leading, 12)
        .padding(.top, 12)
    }

    /// Escape and the clear button both empty the field; onChange then drops the suggestions.
    private func clearMapSearch() { mapSearch = "" }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Search location", text: $mapSearch)
                .foregroundStyle(.primary)
                .onSubmit { Task { await geocodeAndFly() } }
                .onChange(of: mapSearch) { _, query in
                    searchCompleter.update(query: query, region: visibleRegion)
                }
                .frame(width: 280)
                .onExitCommand { clearMapSearch() }
            if !mapSearch.isEmpty {
                Button { clearMapSearch() } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
            Button { Task { await geocodeAndFly() } } label: {
                Image(systemName: "arrow.right").accessibilityLabel("Forward")
                    .fontWeight(.bold)
                    .foregroundStyle(mapSearchError ? .red : .secondary)
            }
            .buttonStyle(.plain)
        }
        .font(.title3)
        .frame(minHeight: 44)
        .searchCapsule()
    }

    private var searchSuggestions: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(searchCompleter.results.prefix(6).enumerated()), id: \.offset) { index, completion in
                Button {
                    Task { await flyTo(completion) }
                } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(completion.title)
                            .font(.callout)
                            .foregroundStyle(.primary)
                        if !completion.subtitle.isEmpty {
                            Text(completion.subtitle)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if index < min(searchCompleter.results.count, 6) - 1 {
                    Divider().opacity(0.3)
                }
            }
        }
        .frame(width: 320, alignment: .leading)
        // Opaque surface, not material -- the map used to bleed through and made
        // the suggestions hard to read.
        .background {
            RoundedRectangle(cornerRadius: 8)
                .fill(Color(nsColor: .windowBackgroundColor))
        }
    }

    private func flyTo(_ completion: MKLocalSearchCompletion) async {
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

    /// Goes to where you are, a step closer on each click: region, city, street. Same as the iPhone.
    private var currentLocationButton: some View {
        Button {
            guard let here = locationManager.currentLocation else {
                locationManager.requestLocation()
                return
            }
            let spans: [Double] = [2.0, 0.2, 0.02]
            let span = spans[locationZoomLevel % spans.count]
            locationZoomLevel += 1
            withAnimation {
                mapPosition = .region(MKCoordinateRegion(center: here.coordinate, span: MKCoordinateSpan(latitudeDelta: span, longitudeDelta: span)))
            }
        } label: {
            Image(systemName: "location.fill")
                .font(.body.weight(.medium))
                .foregroundStyle(.primary)
                .frame(width: 36, height: 36)
                .background(.ultraThinMaterial, in: Circle())
        }
        .buttonStyle(.plain)
        .help("Go to my location")
        .accessibilityLabel("Go to my location")
    }

    private var layerPickerButton: some View {
        Menu {
            ForEach(MapLayerStyle.allCases, id: \.rawValue) { style in
                Button {
                    mapLayerRaw = style.rawValue
                } label: {
                    Label(style.label, systemImage: style.icon)
                }
            }
        } label: {
            Image(systemName: MapLayerStyle(rawValue: mapLayerRaw)?.icon ?? "map.fill")
                .font(.body.weight(.medium))
                .foregroundStyle(.primary)
                .frame(width: 36, height: 36)
                .background(.ultraThinMaterial, in: Circle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help("Map style")
        .accessibilityLabel("Map style")
    }

    private func searchVenues(_ category: VenueCategory) async {
        isSearchingVenues = true
        defer { isSearchingVenues = false }
        let request = MKLocalSearch.Request()
        request.region = visibleRegion
        request.pointOfInterestFilter = MKPointOfInterestFilter(including: [category.poiCategory])
        request.resultTypes = .pointOfInterest
        if let response = try? await MKLocalSearch(request: request).start(), selectedVenueCategory == category {
            venueResults = response.mapItems
        }
    }

    private func aqiColor(_ aqi: Int) -> Color {
        if aqi <= 50 { return .green }
        if aqi <= 100 { return .yellow }
        if aqi <= 150 { return .orange }
        return .red
    }

    private var localEventAnnotations: [LocalEvent] {
        guard appState.situationLocalEventsEnabled else { return [] }
        return localEvents.filter { $0.coordinate != nil }
    }

    private var trafficIncidentAnnotations: [TrafficData.TrafficIncident] {
        guard appState.situationTrafficEnabled, let data = trafficData else { return [] }
        return (data.incidents ?? []).filter { $0.coordinate != nil }
    }

    // Same SF Symbols as the iOS map, no emoji.
    private func localEventSymbol(_ event: LocalEvent) -> String {
        switch event.category {
        case "place": return "building.2.fill"
        case "attraction": return "star.fill"
        case "recreation": return "leaf.fill"
        case "community": return "megaphone.fill"
        case "education": return "graduationcap.fill"
        default: return "mappin"
        }
    }

    private func mapPin(
        color: Color,
        symbol: String,
        size: CGFloat = 12,
        padding: CGFloat = 8
    ) -> some View {
        MapGlyph(symbol: symbol, tint: color, size: max(size * 1.2, 16))
    }

    private func isSmallMove(from old: MKCoordinateRegion, to new: MKCoordinateRegion) -> Bool {
        let zoom = new.span.latitudeDelta / max(old.span.latitudeDelta, 1e-9)
        guard zoom > 0.5, zoom < 2 else { return false }
        return abs(new.center.latitude - old.center.latitude) < old.span.latitudeDelta * 0.25
            && abs(new.center.longitude - old.center.longitude) < old.span.longitudeDelta * 0.25
    }

    /// One load at a time: the newest area wins.
    private func reload(_ region: MKCoordinateRegion) {
        loadTask?.cancel()
        loadTask = Task { await loadData(for: region) }
    }

    private func loadData(for region: MKCoordinateRegion) async {
        error = nil
        flightStatusMessage = nil
        lastLoadedRegion = region
        defer { saveSnapshot() }

        let center = region.center
        let span = region.span
        // /api/flights rejects a bbox wider than 2 deg lat/lon with a 400, so clamp
        // the requested box around the map centre rather than sending the raw span.
        let latHalf = min(span.latitudeDelta / 2, 1.0)
        let lonHalf = min(span.longitudeDelta / 2, 1.0)
        let lamin = center.latitude - latHalf
        let lamax = center.latitude + latHalf
        let lomin = center.longitude - lonHalf
        let lomax = center.longitude + lonHalf

        async let earthquakeLoad = loadEarthquakesIfEnabled(lat: center.latitude, lon: center.longitude)
        async let flightLoad = loadFlightsIfEnabled(lamin: lamin, lomin: lomin, lamax: lamax, lomax: lomax)
        async let incidentLoad = loadIncidentsIfEnabled(lat: center.latitude, lon: center.longitude, box: (lamin, lomin, lamax, lomax))
        async let weatherLoad = loadWeatherIfEnabled(lat: center.latitude, lon: center.longitude)
        async let crimeLoad = loadCrimeIfEnabled(lat: center.latitude, lon: center.longitude)
        async let localEventsLoad = loadLocalEventsIfEnabled(lat: center.latitude, lon: center.longitude)
        async let trafficLoad = loadTrafficIfEnabled(lat: center.latitude, lon: center.longitude, box: (lamin, lomin, lamax, lomax))
        async let wildfireLoad = loadWildfiresIfEnabled(lat: center.latitude, lon: center.longitude)
        async let aqiLoad = loadSection(label: "AQI") { try await EpiphanyAPI.shared.fetchAQI(lat: center.latitude, lon: center.longitude) }

        let earthquakeResult = await earthquakeLoad
        let flightResult = await flightLoad
        let incidentResult = await incidentLoad
        let weatherResult = await weatherLoad
        let crimeResult = await crimeLoad
        let localEventsResult = await localEventsLoad
        let trafficResult = await trafficLoad
        let wildfireResult = await wildfireLoad
        let aqiResult = await aqiLoad
        guard !Task.isCancelled else { return } // a newer area is loading; these are its leftovers

        if earthquakeResult.error == nil || !earthquakeResult.value.isEmpty {
            earthquakes = earthquakeResult.value
        }
        if flightResult.error == nil || !flightResult.value.isEmpty {
            withAnimation(.easeInOut(duration: 2)) { flights = flightResult.value } // slide over to the new fix
        }
        if incidentResult.error == nil || !incidentResult.value.isEmpty {
            incidents = incidentResult.value
        }
        if weatherResult.error == nil || !weatherResult.value.isEmpty {
            weatherAlerts = weatherResult.value
        }
        if crimeResult.error == nil || !crimeResult.value.isEmpty {
            crimeIncidents = crimeResult.value
        }
        if localEventsResult.error == nil || !localEventsResult.value.isEmpty {
            localEvents = localEventsResult.value
        }
        if let td = trafficResult.value {
            trafficData = td
        } else if trafficResult.error == nil {
            trafficData = nil
        }
        if wildfireResult.error == nil || !wildfireResult.value.isEmpty {
            wildfires = wildfireResult.value
        }
        if aqiResult.error == nil || !aqiResult.value.isEmpty {
            aqiReadings = aqiResult.value
        }
        flightStatusMessage = flightResult.error
        fitToEvents()

        let failures = [
            earthquakeResult.error,
            incidentResult.error,
            weatherResult.error,
            crimeResult.error,
            localEventsResult.error,
            trafficResult.error,
        ].compactMap { $0 }
        if !failures.isEmpty {
            error = failures.joined(separator: "  ")
        }
    }

    /// Things that happened, for picking a zoom: no planes, hospitals, schools or parks. Same as iOS.
    private var eventCoordinates: [CLLocationCoordinate2D] {
        var out = incidents.filter { !$0.isInfrastructure && MapWindow.allows($0.reportedAt, hours: mapWindowHours) }.map(\.coordinate)
        out += crimeIncidents.filter { MapWindow.allows($0.timestamp, hours: mapWindowHours) }.map(\.coordinate)
        out += trafficIncidentAnnotations.compactMap(\.coordinate)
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
        lamin: Double, lomin: Double, lamax: Double, lomax: Double
    ) async -> (value: [Flight], error: String?) {
        do {
            let feed = try await EpiphanyAPI.shared.fetchFlights(
                lamin: lamin, lomin: lomin, lamax: lamax, lomax: lomax
            )
            let status = (feed.meta?.status ?? "").lowercased()
            let message: String? = {
                if feed.meta?.degraded == true && feed.states.isEmpty {
                    return "Flights degraded"
                }
                if status == "stale" || status == "cache" || feed.meta?.cached == true {
                    return "\(feed.states.count) cached flights"
                }
                if feed.states.isEmpty {
                    return "0 flights"
                }
                return nil
            }()
            return (feed.states, message)
        } catch {
            return ([], "Flights degraded")
        }
    }

    private func loadEarthquakesIfEnabled(lat: Double, lon: Double) async -> (value: [Earthquake], error: String?) {
        guard appState.situationEarthquakesEnabled else { return ([], nil) }
        return await loadSection(label: "Earthquakes") {
            try await EpiphanyAPI.shared.fetchEarthquakes(lat: lat, lon: lon)
        }
    }

    private func loadFlightsIfEnabled(
        lamin: Double, lomin: Double, lamax: Double, lomax: Double
    ) async -> (value: [Flight], error: String?) {
        guard appState.situationFlightsEnabled else { return ([], nil) }
        return await loadFlights(lamin: lamin, lomin: lomin, lamax: lamax, lomax: lomax)
    }

    private func loadIncidentsIfEnabled(
        lat: Double,
        lon: Double,
        box: (Double, Double, Double, Double)
    ) async -> (value: [Incident], error: String?) {
        guard appState.situationIncidentsEnabled else { return ([], nil) }
        return await loadSection(label: "Incidents") {
            try await EpiphanyAPI.shared.fetchIncidents(lat: lat, lon: lon, lamin: box.0, lomin: box.1, lamax: box.2, lomax: box.3)
        }
    }

    private func loadWeatherIfEnabled(
        lat: Double,
        lon: Double
    ) async -> (value: [WeatherAlert], error: String?) {
        guard appState.situationWeatherEnabled else { return ([], nil) }
        return await loadSection(label: "Weather") {
            try await EpiphanyAPI.shared.fetchWeatherAlerts(lat: lat, lon: lon)
        }
    }

    private func loadCrimeIfEnabled(
        lat: Double,
        lon: Double
    ) async -> (value: [CrimeIncident], error: String?) {
        guard appState.situationCrimeEnabled else { return ([], nil) }
        return await loadSection(label: "Crime") {
            try await EpiphanyAPI.shared.fetchCrime(lat: lat, lon: lon)
        }
    }

    private func loadLocalEventsIfEnabled(
        lat: Double,
        lon: Double
    ) async -> (value: [LocalEvent], error: String?) {
        guard appState.situationLocalEventsEnabled else { return ([], nil) }
        return await loadSection(label: "Local Events") {
            try await EpiphanyAPI.shared.fetchLocalEvents(lat: lat, lon: lon)
        }
    }

    private func loadTrafficIfEnabled(
        lat: Double,
        lon: Double,
        box: (Double, Double, Double, Double)
    ) async -> (value: TrafficData?, error: String?) {
        guard appState.situationTrafficEnabled else { return (nil, nil) }
        do {
            let data = try await EpiphanyAPI.shared.fetchTraffic(lat: lat, lon: lon, lamin: box.0, lomin: box.1, lamax: box.2, lomax: box.3)
            return (data, nil)
        } catch {
            return (nil, "Traffic unavailable")
        }
    }

    private func loadWildfiresIfEnabled(
        lat: Double,
        lon: Double
    ) async -> (value: [Wildfire], error: String?) {
        guard appState.situationWildfiresEnabled else { wildfires = []; return ([], nil) }
        return await loadSection(label: "Wildfires") {
            try await EpiphanyAPI.shared.fetchWildfires(lat: lat, lon: lon)
        }
    }

    private func loadSection<T>(
        label: String, _ operation: () async throws -> T
    ) async -> (value: T, error: String?) where T: RangeReplaceableCollection {
        do {
            return (try await operation(), nil)
        } catch {
            return (.init(), "\(label) unavailable")
        }
    }

    private func restoreSnapshot() {
        guard let data = UserDefaults.standard.data(forKey: snapshotKey),
              let snapshot = try? JSONDecoder().decode(SituationSnapshot.self, from: data)
        else {
            mapPosition = .region(visibleRegion)
            return
        }

        visibleRegion = MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: snapshot.centerLatitude, longitude: snapshot.centerLongitude),
            span: MKCoordinateSpan(latitudeDelta: snapshot.latitudeDelta, longitudeDelta: snapshot.longitudeDelta)
        )
        mapPosition = .region(visibleRegion)
        earthquakes = snapshot.earthquakes.map { $0.model }
        flights = snapshot.flights.map { $0.model }
        incidents = snapshot.incidents.map { $0.model }
        weatherAlerts = snapshot.weatherAlerts.map { $0.model }
        flightStatusMessage = snapshot.flightStatusMessage
    }

    private func saveSnapshot() {
        let snapshot = SituationSnapshot(
            centerLatitude: visibleRegion.center.latitude,
            centerLongitude: visibleRegion.center.longitude,
            latitudeDelta: visibleRegion.span.latitudeDelta,
            longitudeDelta: visibleRegion.span.longitudeDelta,
            earthquakes: earthquakes.map(SnapshotEarthquake.init),
            flights: flights.map(SnapshotFlight.init),
            incidents: incidents.map(SnapshotIncident.init),
            weatherAlerts: weatherAlerts.map(SnapshotWeatherAlert.init),
            flightStatusMessage: flightStatusMessage
        )
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        UserDefaults.standard.set(data, forKey: snapshotKey)
    }

    private var snapshotKey: String { "situation.snapshot.v1" }
}

private enum MapEventDetail: Identifiable {
    case earthquake(Earthquake)
    case flight(Flight)
    case incident(Incident)
    case crime(CrimeIncident)
    case localEvent(LocalEvent)
    case trafficIncident(TrafficData.TrafficIncident)
    case aqi(AQIReading)

    var id: String {
        switch self {
        case .earthquake(let quake): return "quake-\(quake.id)"
        case .flight(let flight): return "flight-\(flight.id)"
        case .incident(let incident): return "incident-\(incident.id)"
        case .crime(let crime): return "crime-\(crime.id)"
        case .localEvent(let event): return "event-\(event.id)"
        case .trafficIncident(let incident): return "traffic-\(incident.id)"
        case .aqi(let r): return "aqi-\(r.idValue)"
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

                if let typeLabel {
                    Text(typeLabel)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .textCase(.uppercase)
                }

                Text(title)
                    .font(.title3.weight(.bold))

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

                ForEach(rows, id: \.label) { row in
                    HStack(alignment: .top) {
                        Text(row.label)
                            .font(.subheadline.weight(.semibold))
                            .frame(width: 92, alignment: .leading)
                        Text(row.value)
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Spacer(minLength: 0)
                    }
                }

                if let coord = eventCoordinate {
                    Map(initialPosition: .region(MKCoordinateRegion(
                        center: coord,
                        span: MKCoordinateSpan(latitudeDelta: 0.01, longitudeDelta: 0.01)
                    ))) {
                        Marker(title, coordinate: coord)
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
                        Label("Directions", systemImage: "arrow.triangle.turn.up.right.diamond.fill")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                    }
                    .controlSize(.large)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        .task {
            guard let coord = eventCoordinate else { return }
            scene = try? await MKLookAroundSceneRequest(coordinate: coord).scene
        }
    }

    private var eventCoordinate: CLLocationCoordinate2D? {
        switch event {
        case .earthquake(let q): return q.coordinate
        case .flight: return nil
        case .incident(let i): return i.coordinate
        case .crime(let c): return c.coordinate
        case .localEvent(let e): return e.coordinate
        case .trafficIncident(let t): return t.coordinate
        case .aqi(let r): return r.coordinate
        }
    }

    private var eventImageURL: URL? {
        if case .localEvent(let e) = event, let img = e.imageUrl {
            return URL(string: img)
        }
        return nil
    }

    private var typeLabel: String? {
        if case .localEvent(let e) = event {
            return e.isPlace ? "Place" : "Event"
        }
        return nil
    }

    private var title: String {
        switch event {
        case .earthquake(let quake): return quake.title
        case .flight(let flight): return flight.callsign
        case .incident(let incident): return incident.title
        case .crime(let crime): return crime.title
        case .localEvent(let event): return event.title
        case .trafficIncident(let incident): return incident.title ?? "Traffic Incident"
        case .aqi(let r): return "AQI \(r.displayAQI) -- \(r.city ?? "Station")"
        }
    }

    private var subtitle: String? {
        switch event {
        case .earthquake(let quake): return quake.place
        case .flight(let flight): return flight.origin ?? flight.destination
        case .incident(let incident): return incident.summary ?? (incident.isInfrastructure ? incident.category.replacingOccurrences(of: "_", with: " ").capitalized : nil)
        case .crime(let crime): return crime.category
        case .localEvent(let event): return event.eventDescription ?? event.venue
        case .trafficIncident(let incident): return incident.severity?.capitalized
        case .aqi(let r): return r.aqiLevel
        }
    }

    private var rows: [(label: String, value: String)] {
        switch event {
        case .earthquake(let quake):
            return [
                ("Magnitude", String(format: "%.1f", quake.magnitude)),
                ("Depth", quake.depthKm.map { String(format: "%.1f km", $0) } ?? "Unknown"),
                ("Latitude", String(format: "%.4f", quake.latitude)),
                ("Longitude", String(format: "%.4f", quake.longitude)),
                ("Time", quake.ageText ?? quake.occurredAt ?? "Unknown"),
            ]
        case .flight(let flight):
            return [
                ("Origin", flight.origin ?? "Unknown"),
                ("Destination", flight.destination ?? "Unknown"),
                ("Altitude", flight.altitudeFeet.map { "\($0) ft" } ?? "Unknown"),
                ("Latitude", String(format: "%.4f", flight.latitude)),
                ("Longitude", String(format: "%.4f", flight.longitude)),
                ("Status", flight.status ?? "Live"),
            ]
        case .incident(let incident):
            var result: [(label: String, value: String)] = [
                ("Type", incident.title),
                ("Category", incident.category.replacingOccurrences(of: "_", with: " ").capitalized),
                ("Severity", incident.severity.capitalized),
            ]
            if let summary = incident.summary { result.append(("Summary", summary)) }
            if let reported = incident.reportedAt { result.append(("Reported", reported)) }
            result.append(("Latitude", String(format: "%.4f", incident.latitude)))
            result.append(("Longitude", String(format: "%.4f", incident.longitude)))
            return result
        case .crime(let crime):
            return [
                ("Category", crime.category),
                ("Severity", crime.severity.capitalized),
                ("Latitude", String(format: "%.4f", crime.latitude)),
                ("Longitude", String(format: "%.4f", crime.longitude)),
                ("Time", crime.timestamp ?? "Unknown"),
                ("Source", crime.source ?? "Unknown"),
            ]
        case .localEvent(let event):
            var result: [(label: String, value: String)] = []
            // For places the venue is the same as the title, so skip the duplicate.
            if let venue = event.venue, !(event.isPlace && venue == event.title) {
                result.append((event.isPlace ? "Place" : "Venue", venue))
            }
            if let desc = event.eventDescription, !desc.isEmpty { result.append(("About", desc)) }
            if let date = event.date, !event.isPlace { result.append(("Date", date)) }
            if let source = event.source { result.append(("Source", source.capitalized)) }
            if let lat = event.latitude, let lon = event.longitude {
                result.append(("Latitude", String(format: "%.4f", lat)))
                result.append(("Longitude", String(format: "%.4f", lon)))
            }
            return result.isEmpty ? [("Info", "No details available")] : result
        case .trafficIncident(let incident):
            var result: [(label: String, value: String)] = []
            if let status = incident.status {
                result.append(("Status", status.capitalized))
            }
            if let severity = incident.severity {
                result.append(("Severity", severity.capitalized))
            }
            if let lat = incident.latitude, let lon = incident.longitude {
                result.append(("Latitude", String(format: "%.4f", lat)))
                result.append(("Longitude", String(format: "%.4f", lon)))
            }
            return result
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

private struct SituationSnapshot: Codable {
    let centerLatitude: Double
    let centerLongitude: Double
    let latitudeDelta: Double
    let longitudeDelta: Double
    let earthquakes: [SnapshotEarthquake]
    let flights: [SnapshotFlight]
    let incidents: [SnapshotIncident]
    let weatherAlerts: [SnapshotWeatherAlert]
    let flightStatusMessage: String?
}

private struct SnapshotEarthquake: Codable {
    let id: String
    let title: String
    let magnitude: Double
    let latitude: Double
    let longitude: Double
    let depthKm: Double?
    let place: String?
    let occurredAt: String?

    init(_ quake: Earthquake) {
        id = quake.id; title = quake.title; magnitude = quake.magnitude
        latitude = quake.latitude; longitude = quake.longitude
        depthKm = quake.depthKm; place = quake.place; occurredAt = quake.occurredAt
    }

    var model: Earthquake {
        Earthquake(id: id, title: title, magnitude: magnitude, latitude: latitude,
                   longitude: longitude, depthKm: depthKm, place: place, occurredAt: occurredAt)
    }
}

private struct SnapshotFlight: Codable {
    let id: String; let callsign: String; let origin: String?; let destination: String?
    let latitude: Double; let longitude: Double; let altitudeFeet: Int?; let status: String?

    init(_ flight: Flight) {
        id = flight.id; callsign = flight.callsign; origin = flight.origin
        destination = flight.destination; latitude = flight.latitude
        longitude = flight.longitude; altitudeFeet = flight.altitudeFeet; status = flight.status
    }

    var model: Flight {
        Flight(id: id, callsign: callsign, origin: origin, destination: destination,
               latitude: latitude, longitude: longitude, altitudeFeet: altitudeFeet,
               velocityKnots: nil, headingDeg: nil, status: status)
    }
}

private struct SnapshotIncident: Codable {
    let id: String; let title: String; let severity: String
    let latitude: Double; let longitude: Double; let summary: String?; let reportedAt: String?

    init(_ incident: Incident) {
        id = incident.id; title = incident.title; severity = incident.severity
        latitude = incident.latitude; longitude = incident.longitude
        summary = incident.summary; reportedAt = incident.reportedAt
    }

    var model: Incident {
        Incident(id: id, title: title, severity: severity, latitude: latitude,
                 longitude: longitude, summary: summary, reportedAt: reportedAt)
    }
}

private struct SnapshotWeatherAlert: Codable {
    let id: String; let title: String; let severity: String
    let summary: String?; let effectiveAt: String?; let expiresAt: String?

    init(_ alert: WeatherAlert) {
        id = alert.id; title = alert.title; severity = alert.severity
        summary = alert.summary; effectiveAt = alert.effectiveAt; expiresAt = alert.expiresAt
    }

    var model: WeatherAlert {
        WeatherAlert(id: id, title: title, severity: severity, summary: summary,
                     effectiveAt: effectiveAt, expiresAt: expiresAt)
    }
}

extension MKMapItem: @retroactive Identifiable {}

private extension View {
    // Apple's own place card: hours, ratings, photos, price. No API key. Older OS keeps our sheet.
    @ViewBuilder
    func venueDetail(_ item: Binding<MKMapItem?>) -> some View {
        if #available(macOS 15, *) {
            mapItemDetailSheet(item: item, displaysMap: false)
        } else {
            sheet(item: item) { venue in
                VenueDetailSheet(item: venue).dismissOnClickOutside()
            }
        }
    }
}

private struct VenueDetailSheet: View {
    let item: MKMapItem
    @Environment(\.dismiss) private var dismiss
    @State private var scene: MKLookAroundScene?
    @State private var loadingScene = true
    @State private var venueDetails: VenueDetails?

    var body: some View {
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
        .frame(minWidth: 360, minHeight: 420)
        .task {
            // Our own pins carry no Apple place id, so fall back to the imagery at the coordinate.
            scene = try? await MKLookAroundSceneRequest(mapItem: item).scene
            if scene == nil { scene = try? await MKLookAroundSceneRequest(coordinate: item.placemark.coordinate).scene }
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
    private var lookAroundPreview: some View {
        if let scene {
            LookAroundPreview(initialScene: scene)
                .frame(height: 180)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else if loadingScene {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(.ultraThinMaterial)
                .frame(height: 180)
                .overlay { ProgressView() }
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
        }
    }
}

/// Venue pin: springs in when it appears and bounces up when selected. Skipped under Reduce Motion.
private struct VenuePin: View {
    let cat: VenueCategory
    let selected: Bool
    let action: () -> Void
    @State private var shown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            MapGlyph(symbol: cat.icon, tint: cat.tint, selected: selected)
        }
        .buttonStyle(.plain)
        .scaleEffect(shown ? (selected ? 1.25 : 1) : 0.2, anchor: .bottom)
        .opacity(shown ? 1 : 0)
        .animation(reduceMotion ? nil : .spring(response: 0.35, dampingFraction: 0.6), value: shown)
        .animation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.55), value: selected)
        .onAppear { shown = true }
    }
}
