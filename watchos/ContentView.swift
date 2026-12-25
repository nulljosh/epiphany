import SwiftUI

struct ContentView: View {
    var body: some View {
        TabView {
            PortfolioGlance()
            PerformanceView()
            MarketView()
            WatchlistView()
        }
        .tabViewStyle(.verticalPage)
    }
}
