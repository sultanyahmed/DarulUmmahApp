This is a Kotlin Multiplatform project targeting Android, iOS.

### GitHub Pages

The app information page and privacy policy are published from `docs/`:

- [App information](https://sultanyahmed.github.io/DarulUmmahApp/)
- [Privacy policy](https://sultanyahmed.github.io/DarulUmmahApp/privacy-policy.html)

In the repository's **Settings → Pages**, use **Deploy from a branch** with
the `main` branch and `/docs` folder. Push changes to `main` to publish them.
Keep `docs/index.html` as the site entry point so the root URL works.

* [/composeApp](./composeApp/src) is for code that will be shared across your Compose Multiplatform applications.
  It contains several subfolders:
    - [commonMain](./composeApp/src/commonMain/kotlin) is for code that’s common for all targets.
    - Other folders are for Kotlin code that will be compiled for only the platform indicated in the folder name.
      For example, if you want to use Apple’s CoreCrypto for the iOS part of your Kotlin app,
      the [iosMain](./composeApp/src/iosMain/kotlin) folder would be the right place for such calls.
      Similarly, if you want to edit the Desktop (JVM) specific part, the [jvmMain](./composeApp/src/jvmMain/kotlin)
      folder is the appropriate location.

* [/iosApp](./iosApp/iosApp) contains iOS applications. Even if you’re sharing your UI with Compose Multiplatform,
  you need this entry point for your iOS app. This is also where you should add SwiftUI code for your project.

### Build and Run Android Application

To build and run the development version of the Android app, use the run configuration from the run widget
in your IDE’s toolbar or build it directly from the terminal:

- on macOS/Linux
  ```shell
  ./gradlew :composeApp:assembleDebug
  ```
- on Windows
  ```shell
  .\gradlew.bat :composeApp:assembleDebug
  ```

### Build and Run iOS Application

To build and run the iOS app on a Mac:

1. Open `iosApp/iosApp.xcodeproj` in Xcode.
2. Select the shared `iosApp` scheme.
3. Select an iPhone simulator or your connected iPhone.
4. In Signing & Capabilities, select your Apple development team if Xcode asks for one.
5. Run the app.

The Xcode build phase runs `./gradlew :composeApp:embedAndSignAppleFrameworkForXcode`
from the repository root to build and embed the shared Compose framework.

---

Learn more about [Kotlin Multiplatform](https://www.jetbrains.com/help/kotlin-multiplatform-dev/get-started.html)…
