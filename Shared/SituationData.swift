import CoreLocation
import Foundation
import SwiftUI

private extension KeyedDecodingContainer {
    func lossyString(forKey key: Key) -> String? {
        if let value = try? decodeIfPresent(String.self, forKey: key) {
            return value
        }
        if let value = try? decodeIfPresent(Double.self, forKey: key) {
            return String(value)
        }
        if let value = try? decodeIfPresent(Int.self, forKey: key) {
            return String(value)
        }
        return nil
    }

    func lossyDouble(forKey key: Key) -> Double? {
        if let value = try? decodeIfPresent(Double.self, forKey: key) {
            return value
        }
        if let value = try? decodeIfPresent(Int.self, forKey: key) {
            return Double(value)
        }
        if let value = try? decodeIfPresent(String.self, forKey: key) {
            return Double(value)
        }
        return nil
    }

    func lossyInt(forKey key: Key) -> Int? {
        if let value = try? decodeIfPresent(Int.self, forKey: key) {
            return value
        }
        if let value = try? decodeIfPresent(Double.self, forKey: key) {
            return Int(value)
        }
        if let value = try? decodeIfPresent(String.self, forKey: key) {
            return Int(Double(value) ?? 0)
        }
        return nil
    }
}

struct Earthquake: Codable, Identifiable {
    let id: String
    let title: String
    let magnitude: Double
    let latitude: Double
    let longitude: Double
    let depthKm: Double?
    let place: String?
    let occurredAt: String?

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    /// USGS sends epoch milliseconds; older payloads sent ISO 8601.
    var occurredDate: Date? {
        guard let occurredAt else { return nil }
        if let ms = Double(occurredAt) { return Date(timeIntervalSince1970: ms / 1000) }
        return ISO8601DateFormatter().date(from: occurredAt)
    }

    /// "42 minutes ago", or nil when the time is unknown.
    var ageText: String? {
        occurredDate.map { RelativeDateTimeFormatter().localizedString(for: $0, relativeTo: .now) }
    }

    enum CodingKeys: String, CodingKey {
        case id, title, magnitude, latitude, longitude, place
        case mag, lat, lon, time, depth
        case depthKm = "depth_km"
        case occurredAt = "occurred_at"
    }

    init(
        id: String,
        title: String,
        magnitude: Double,
        latitude: Double,
        longitude: Double,
        depthKm: Double?,
        place: String?,
        occurredAt: String?
    ) {
        self.id = id
        self.title = title
        self.magnitude = magnitude
        self.latitude = latitude
        self.longitude = longitude
        self.depthKm = depthKm
        self.place = place
        self.occurredAt = occurredAt
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        magnitude = container.lossyDouble(forKey: .magnitude)
            ?? container.lossyDouble(forKey: .mag)
            ?? 0
        latitude = container.lossyDouble(forKey: .latitude)
            ?? container.lossyDouble(forKey: .lat)
            ?? 0
        longitude = container.lossyDouble(forKey: .longitude)
            ?? container.lossyDouble(forKey: .lon)
            ?? 0
        depthKm = container.lossyDouble(forKey: .depthKm)
            ?? container.lossyDouble(forKey: .depth)
        place = container.lossyString(forKey: .place)
        occurredAt = container.lossyString(forKey: .occurredAt)
            ?? container.lossyString(forKey: .time)
        title = try container.decodeIfPresent(String.self, forKey: .title)
            ?? place
            ?? "Earthquake"
        id = container.lossyString(forKey: .id)
            ?? "\(title)-\(occurredAt ?? "unknown")-\(latitude)-\(longitude)"
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(title, forKey: .title)
        try container.encode(magnitude, forKey: .magnitude)
        try container.encode(latitude, forKey: .latitude)
        try container.encode(longitude, forKey: .longitude)
        try container.encodeIfPresent(depthKm, forKey: .depthKm)
        try container.encodeIfPresent(place, forKey: .place)
        try container.encodeIfPresent(occurredAt, forKey: .occurredAt)
    }
}

struct Flight: Codable, Identifiable {
    let id: String
    let callsign: String
    let origin: String?
    let destination: String?
    var latitude: Double
    var longitude: Double
    let altitudeFeet: Int?
    let velocityKnots: Int?
    let headingDeg: Int?
    let status: String?
    /// passenger, cargo, military or private, from /api/flights; nil in old snapshots.
    var kind: String? = nil

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    mutating func advance(seconds: TimeInterval) {
        guard let velocityKnots, let headingDeg, velocityKnots > 0, seconds > 0 else { return }
        let distanceMeters = Double(velocityKnots) * seconds * 1852 / 3600
        let heading = Double(headingDeg) * .pi / 180
        latitude += distanceMeters * cos(heading) / 111_320
        longitude += distanceMeters * sin(heading) /
            (111_320 * max(abs(cos(latitude * .pi / 180)), 0.01))
    }

    /// How often the maps move the planes. The move is drawn over the same time, so they glide instead of hopping.
    static let tick: TimeInterval = 0.5

    enum CodingKeys: String, CodingKey {
        case id, callsign, origin, destination, latitude, longitude, status, kind
        case icao24, lat, lon, altitude, velocity, heading
        case altitudeFeet = "altitude_feet"
        case velocityKnots = "velocity_knots"
        case headingDeg = "heading_deg"
    }

    init(
        id: String,
        callsign: String,
        origin: String?,
        destination: String?,
        latitude: Double,
        longitude: Double,
        altitudeFeet: Int?,
        velocityKnots: Int?,
        headingDeg: Int?,
        status: String?,
        kind: String? = nil
    ) {
        self.id = id
        self.callsign = callsign
        self.origin = origin
        self.destination = destination
        self.latitude = latitude
        self.longitude = longitude
        self.altitudeFeet = altitudeFeet
        self.velocityKnots = velocityKnots
        self.headingDeg = headingDeg
        self.status = status
        self.kind = kind
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let fallbackId = container.lossyString(forKey: .icao24) ?? UUID().uuidString
        id = container.lossyString(forKey: .id) ?? fallbackId
        callsign = container.lossyString(forKey: .callsign) ?? fallbackId.uppercased()
        origin = container.lossyString(forKey: .origin)
        destination = container.lossyString(forKey: .destination)
        latitude = container.lossyDouble(forKey: .latitude)
            ?? container.lossyDouble(forKey: .lat)
            ?? 0
        longitude = container.lossyDouble(forKey: .longitude)
            ?? container.lossyDouble(forKey: .lon)
            ?? 0
        altitudeFeet = container.lossyInt(forKey: .altitudeFeet)
            ?? container.lossyInt(forKey: .altitude)
        velocityKnots = container.lossyInt(forKey: .velocityKnots)
            ?? container.lossyInt(forKey: .velocity)
        headingDeg = container.lossyInt(forKey: .headingDeg)
            ?? container.lossyInt(forKey: .heading)
        status = container.lossyString(forKey: .status)
        kind = container.lossyString(forKey: .kind)
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(callsign, forKey: .callsign)
        try container.encodeIfPresent(origin, forKey: .origin)
        try container.encodeIfPresent(destination, forKey: .destination)
        try container.encode(latitude, forKey: .latitude)
        try container.encode(longitude, forKey: .longitude)
        try container.encodeIfPresent(altitudeFeet, forKey: .altitudeFeet)
        try container.encodeIfPresent(velocityKnots, forKey: .velocityKnots)
        try container.encodeIfPresent(headingDeg, forKey: .headingDeg)
        try container.encodeIfPresent(status, forKey: .status)
        try container.encodeIfPresent(kind, forKey: .kind)
    }
}

struct Incident: Codable, Identifiable {
    let id: String
    let title: String
    let severity: String
    let category: String
    let latitude: Double
    let longitude: Double
    let summary: String?
    let reportedAt: String?

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    enum CodingKeys: String, CodingKey {
        case id, title, severity, category, latitude, longitude, summary
        case type, lat, lon, description
        case reportedAt = "reported_at"
    }

    init(
        id: String,
        title: String,
        severity: String,
        category: String = "infrastructure",
        latitude: Double,
        longitude: Double,
        summary: String?,
        reportedAt: String?
    ) {
        self.id = id
        self.title = title
        self.severity = severity
        self.category = category
        self.latitude = latitude
        self.longitude = longitude
        self.summary = summary
        self.reportedAt = reportedAt
    }

    private static let lowSignalTypes: Set<String> = [
        "gate", "bollard", "barrier", "cattle grid", "cycle barrier",
        "debris", "jersey barrier", "log", "spikes", "stile",
        "swing gate", "toll booth", "turnstile", "block",
        "fire hydrant", "fire extinguisher", "defibrillator",
        "phone", "siren", "assembly point", "drinking water",
        "traffic calming", "speed camera", "speed bump",
    ]

    private static func normalizeTitle(_ raw: String) -> String {
        let cleaned = raw
            .replacingOccurrences(of: "_", with: " ")
            .replacingOccurrences(of: "-", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.split(separator: " ")
            .map { $0.prefix(1).uppercased() + $0.dropFirst().lowercased() }
            .joined(separator: " ")
    }

    static func isLowSignal(_ raw: String) -> Bool {
        lowSignalTypes.contains(raw.lowercased().trimmingCharacters(in: .whitespacesAndNewlines))
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let rawTitle = container.lossyString(forKey: .title)
            ?? container.lossyString(forKey: .type)
            ?? "Incident"
        title = Self.normalizeTitle(rawTitle)
        severity = container.lossyString(forKey: .severity) ?? "info"
        category = container.lossyString(forKey: .category) ?? "infrastructure"
        latitude = container.lossyDouble(forKey: .latitude)
            ?? container.lossyDouble(forKey: .lat)
            ?? 0
        longitude = container.lossyDouble(forKey: .longitude)
            ?? container.lossyDouble(forKey: .lon)
            ?? 0
        summary = container.lossyString(forKey: .summary)
            ?? container.lossyString(forKey: .description)
        reportedAt = container.lossyString(forKey: .reportedAt)
        id = container.lossyString(forKey: .id)
            ?? "\(rawTitle)-\(latitude)-\(longitude)"
    }

    var isInfrastructure: Bool {
        category != "construction"
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(title, forKey: .title)
        try container.encode(severity, forKey: .severity)
        try container.encode(category, forKey: .category)
        try container.encode(latitude, forKey: .latitude)
        try container.encode(longitude, forKey: .longitude)
        try container.encodeIfPresent(summary, forKey: .summary)
        try container.encodeIfPresent(reportedAt, forKey: .reportedAt)
    }
}

struct WeatherAlert: Codable, Identifiable {
    let id: String
    let title: String
    let severity: String
    let summary: String?
    let effectiveAt: String?
    let expiresAt: String?
    let lat: Double?
    let lon: Double?
    /// red, orange or yellow risk colour and the warned area's outline, when the source sends one.
    var colour: String? = nil
    var shape: AlertShape? = nil

    var coordinate: CLLocationCoordinate2D? {
        guard let lat, let lon else { return nil }
        return CLLocationCoordinate2D(latitude: lat, longitude: lon)
    }

    var polygons: [[CLLocationCoordinate2D]] {
        (shape?.rings ?? []).map { $0.compactMap { $0.count >= 2 ? CLLocationCoordinate2D(latitude: $0[1], longitude: $0[0]) : nil } }
    }

    var fill: Color {
        switch colour { case "red": .red; case "orange": .orange; default: .yellow }
    }

    /// Whether the warned area covers a point (ray casting on each outer ring). Mirrors covers in alertHere.js.
    func covers(_ p: CLLocationCoordinate2D) -> Bool {
        polygons.contains { ring in
            var inside = false
            var j = ring.count - 1
            for i in ring.indices {
                let (a, b) = (ring[i], ring[j])
                if (a.latitude > p.latitude) != (b.latitude > p.latitude),
                   p.longitude < (b.longitude - a.longitude) * (p.latitude - a.latitude) / (b.latitude - a.latitude) + a.longitude {
                    inside.toggle()
                }
                j = i
            }
            return inside
        }
    }

    /// The worst warning (red, then orange, then yellow) whose area covers `p`.
    static func here(_ alerts: [WeatherAlert], at p: CLLocationCoordinate2D) -> WeatherAlert? {
        let rank = ["red": 3, "orange": 2, "yellow": 1]
        return alerts.filter { $0.covers(p) }.max { (rank[$0.colour ?? ""] ?? 0) < (rank[$1.colour ?? ""] ?? 0) }
    }

    enum CodingKeys: String, CodingKey {
        case id, title, severity, summary, lat, lon, colour
        case shape = "geometry"
        case event, headline, expires
        case effectiveAt = "effective_at"
        case expiresAt = "expires_at"
    }

    init(
        id: String,
        title: String,
        severity: String,
        summary: String?,
        effectiveAt: String?,
        expiresAt: String?,
        lat: Double? = nil,
        lon: Double? = nil
    ) {
        self.id = id
        self.title = title
        self.severity = severity
        self.summary = summary
        self.effectiveAt = effectiveAt
        self.expiresAt = expiresAt
        self.lat = lat
        self.lon = lon
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let fallbackTitle = container.lossyString(forKey: .title)
            ?? container.lossyString(forKey: .event)
            ?? "Weather Alert"
        title = fallbackTitle
        severity = container.lossyString(forKey: .severity) ?? "info"
        summary = container.lossyString(forKey: .summary)
            ?? container.lossyString(forKey: .headline)
        effectiveAt = container.lossyString(forKey: .effectiveAt)
        expiresAt = container.lossyString(forKey: .expiresAt)
            ?? container.lossyString(forKey: .expires)
        id = container.lossyString(forKey: .id)
            ?? "\(fallbackTitle)-\(expiresAt ?? "none")"
        lat = container.lossyDouble(forKey: .lat)
        lon = container.lossyDouble(forKey: .lon)
        colour = container.lossyString(forKey: .colour)
        shape = try? container.decodeIfPresent(AlertShape.self, forKey: .shape)
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encodeIfPresent(colour, forKey: .colour)
        try container.encodeIfPresent(shape, forKey: .shape)
        try container.encode(id, forKey: .id)
        try container.encode(title, forKey: .title)
        try container.encode(severity, forKey: .severity)
        try container.encodeIfPresent(summary, forKey: .summary)
        try container.encodeIfPresent(effectiveAt, forKey: .effectiveAt)
        try container.encodeIfPresent(expiresAt, forKey: .expiresAt)
        try container.encodeIfPresent(lat, forKey: .lat)
        try container.encodeIfPresent(lon, forKey: .lon)
    }
}

/// Outer rings of a GeoJSON Polygon or MultiPolygon, as [lon, lat] pairs. Holes are dropped; a shaded area doesn't need them.
struct AlertShape: Codable {
    let rings: [[[Double]]]

    enum CodingKeys: String, CodingKey { case type, coordinates }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decode(String.self, forKey: .type) {
        case "Polygon": rings = Array(try c.decode([[[Double]]].self, forKey: .coordinates).prefix(1))
        case "MultiPolygon": rings = try c.decode([[[[Double]]]].self, forKey: .coordinates).compactMap(\.first)
        default: rings = []
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode("MultiPolygon", forKey: .type)
        try c.encode(rings.map { [$0] }, forKey: .coordinates)
    }
}

// MARK: - Crime Incident

struct CrimeIncident: Codable, Identifiable {
    let id: String
    let title: String
    let category: String
    let severity: String
    let latitude: Double
    let longitude: Double
    let timestamp: String?
    let source: String?

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    enum CodingKeys: String, CodingKey {
        case id, title, category, severity, timestamp, source
        case lat, lng, latitude, longitude
    }

    init(
        id: String, title: String, category: String, severity: String,
        latitude: Double, longitude: Double, timestamp: String?, source: String?
    ) {
        self.id = id; self.title = title; self.category = category
        self.severity = severity; self.latitude = latitude; self.longitude = longitude
        self.timestamp = timestamp; self.source = source
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        title = container.lossyString(forKey: .title) ?? "Crime incident"
        category = container.lossyString(forKey: .category) ?? "Unknown"
        severity = container.lossyString(forKey: .severity) ?? "low"
        latitude = container.lossyDouble(forKey: .latitude)
            ?? container.lossyDouble(forKey: .lat) ?? 0
        longitude = container.lossyDouble(forKey: .longitude)
            ?? container.lossyDouble(forKey: .lng) ?? 0
        timestamp = container.lossyString(forKey: .timestamp)
        source = container.lossyString(forKey: .source)
        id = container.lossyString(forKey: .id)
            ?? "\(title)-\(latitude)-\(longitude)-\(timestamp ?? "")"
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(id, forKey: .id)
        try container.encode(title, forKey: .title)
        try container.encode(category, forKey: .category)
        try container.encode(severity, forKey: .severity)
        try container.encode(latitude, forKey: .latitude)
        try container.encode(longitude, forKey: .longitude)
        try container.encodeIfPresent(timestamp, forKey: .timestamp)
        try container.encodeIfPresent(source, forKey: .source)
    }
}

// MARK: - Local Event

struct LocalEvent: Codable, Identifiable {
    let title: String
    let source: String?
    let latitude: Double?
    let longitude: Double?
    let date: String?
    let url: String?
    let venue: String?
    let eventDescription: String?
    let kind: String?
    let category: String?
    let imageUrl: String?
    private let _stableId: String

    var id: String { _stableId }

    var isPlace: Bool { kind == "place" }

    var coordinate: CLLocationCoordinate2D? {
        guard let latitude, let longitude, latitude != 0, longitude != 0 else { return nil }
        return CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    enum CodingKeys: String, CodingKey {
        case title, source, date, url, venue, description
        case latitude, longitude, lat, lon, lng
        case kind, category, image
    }

    enum StableIdCodingKey: String, CodingKey {
        case _stableId
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        title = (try? container.decode(String.self, forKey: .title)) ?? "Event"
        source = try? container.decodeIfPresent(String.self, forKey: .source)
        latitude = container.lossyDouble(forKey: .latitude)
            ?? container.lossyDouble(forKey: .lat)
        longitude = container.lossyDouble(forKey: .longitude)
            ?? container.lossyDouble(forKey: .lon)
            ?? container.lossyDouble(forKey: .lng)
        date = try? container.decodeIfPresent(String.self, forKey: .date)
        url = try? container.decodeIfPresent(String.self, forKey: .url)
        venue = try? container.decodeIfPresent(String.self, forKey: .venue)
        eventDescription = try? container.decodeIfPresent(String.self, forKey: .description)
        kind = try? container.decodeIfPresent(String.self, forKey: .kind)
        category = try? container.decodeIfPresent(String.self, forKey: .category)
        imageUrl = try? container.decodeIfPresent(String.self, forKey: .image)

        if let idContainer = try? decoder.container(keyedBy: StableIdCodingKey.self),
           let persisted = try? idContainer.decode(String.self, forKey: ._stableId) {
            _stableId = persisted
        } else if venue != nil || date != nil || (latitude != nil && longitude != nil) {
            _stableId = "\(title)-\(venue ?? "")-\(date ?? "")-\(latitude ?? 0)-\(longitude ?? 0)"
        } else {
            _stableId = UUID().uuidString
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(title, forKey: .title)
        try container.encodeIfPresent(source, forKey: .source)
        try container.encodeIfPresent(latitude, forKey: .latitude)
        try container.encodeIfPresent(longitude, forKey: .longitude)
        try container.encodeIfPresent(date, forKey: .date)
        try container.encodeIfPresent(url, forKey: .url)
        try container.encodeIfPresent(venue, forKey: .venue)
        try container.encodeIfPresent(eventDescription, forKey: .description)
        try container.encodeIfPresent(kind, forKey: .kind)
        try container.encodeIfPresent(category, forKey: .category)
        try container.encodeIfPresent(imageUrl, forKey: .image)
        var idContainer = encoder.container(keyedBy: StableIdCodingKey.self)
        try idContainer.encode(_stableId, forKey: ._stableId)
    }
}

struct PlacesResponse: Decodable {
    let places: [LocalEvent]
}

// MARK: - Traffic Data

struct TrafficData: Codable {
    let flow: TrafficFlow?
    let incidents: [TrafficIncident]?

    struct TrafficFlow: Codable {
        let congestion: String?
        let currentSpeed: Double?
        let freeFlowSpeed: Double?
    }

    struct TrafficIncident: Codable, Identifiable {
        let rawId: String?
        let title: String?
        let latitude: Double?
        let longitude: Double?
        let severity: String?
        let status: String?
        private let _stableId: String

        var id: String { _stableId }
        var isResolved: Bool { status == "resolved" }

        enum CodingKeys: String, CodingKey {
            case id, title, severity, status, latitude, longitude, lat, lon
        }

        private enum StableIdCodingKey: String, CodingKey {
            case _stableId
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            rawId = try? container.decodeIfPresent(String.self, forKey: .id)
            title = try? container.decodeIfPresent(String.self, forKey: .title)
            severity = try? container.decodeIfPresent(String.self, forKey: .severity)
            status = try? container.decodeIfPresent(String.self, forKey: .status)
            latitude = container.lossyDouble(forKey: .latitude)
                ?? container.lossyDouble(forKey: .lat)
            longitude = container.lossyDouble(forKey: .longitude)
                ?? container.lossyDouble(forKey: .lon)

            if let idContainer = try? decoder.container(keyedBy: StableIdCodingKey.self),
               let persisted = try? idContainer.decode(String.self, forKey: ._stableId) {
                _stableId = persisted
            } else if let raw = rawId, !raw.isEmpty {
                _stableId = raw
            } else {
                _stableId = "\(title ?? "traffic")-\(latitude ?? 0)-\(longitude ?? 0)-\(UUID().uuidString)"
            }
        }

        func encode(to encoder: Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encodeIfPresent(rawId, forKey: .id)
            try container.encodeIfPresent(title, forKey: .title)
            try container.encodeIfPresent(severity, forKey: .severity)
            try container.encodeIfPresent(status, forKey: .status)
            try container.encodeIfPresent(latitude, forKey: .latitude)
            try container.encodeIfPresent(longitude, forKey: .longitude)
            var idContainer = encoder.container(keyedBy: StableIdCodingKey.self)
            try idContainer.encode(_stableId, forKey: ._stableId)
        }

        var coordinate: CLLocationCoordinate2D? {
            guard let latitude, let longitude else { return nil }
            return CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
        }
    }
}

// MARK: - Wildfire

struct WildfireResponse: Codable {
    let fires: [Wildfire]
    let source: String?
    let count: Int
}

struct Wildfire: Codable, Identifiable {
    let lat: Double
    let lon: Double
    let confidence: String?
    let brightness: Double?
    let date: String?
    let time: String?

    var id: String { "\(lat)-\(lon)-\(date ?? "")" }

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: lat, longitude: lon)
    }
}

// MARK: - AQI

struct AQIResponse: Codable {
    let readings: [AQIReading]
    let count: Int
}

struct AQIReading: Codable, Identifiable {
    let id: Int?
    let lat: Double
    let lon: Double
    let city: String?
    let parameter: String?
    let value: Double?
    let unit: String?
    let aqi: Int?
    let lastUpdated: String?

    var stableId: String { "\(lat)-\(lon)-\(city ?? "")" }
    var computedId: String { id.map(String.init) ?? stableId }
    var idValue: String { computedId }

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: lat, longitude: lon)
    }

    var displayAQI: Int { aqi ?? Int(value ?? 0) }

    var aqiLevel: String {
        let v = displayAQI
        if v <= 50 { return "Good" }
        if v <= 100 { return "Moderate" }
        if v <= 150 { return "Unhealthy (Sensitive)" }
        return "Unhealthy"
    }

    enum CodingKeys: String, CodingKey {
        case id, lat, lon, city, parameter, value, unit, aqi
        case lastUpdated
    }
}
