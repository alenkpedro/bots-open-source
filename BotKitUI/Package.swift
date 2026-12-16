// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "BotKitUI",
    platforms: [.macOS(.v15), .iOS(.v18)],
    products: [.library(name: "BotKitUI", targets: ["BotKitUI"])],
    targets: [
        // Inter (OFL, Fonts/OFL.txt): the app's typeface, the closest free one to the Grok app's Universal Sans.
        .target(name: "BotKitUI", resources: [.copy("Fonts")]),
        .executableTarget(name: "DesignGallery", dependencies: ["BotKitUI"]),
        .testTarget(name: "BotKitUITests", dependencies: ["BotKitUI"]),
    ],
    swiftLanguageModes: [.v5]
)
