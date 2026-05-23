# App Encryption Documentation

App name: Darul Ummah Shadwell

Bundle ID: com.sultanyahmed.darulummahapp

## Encryption Use

The app does not implement, include, or expose proprietary encryption algorithms.

The app does not implement custom cryptographic functionality such as AES, RSA, elliptic curve cryptography, hashing for security purposes, key exchange, encrypted file storage, encrypted messaging, VPN functionality, or end-to-end encryption.

The app uses standard network connections to communicate with external services, including Supabase, YouTube, and public website links. These connections may use HTTPS/TLS provided by Apple's operating system networking stack and standard third-party networking libraries.

## Export Compliance Classification

The app's encryption use is limited to standard HTTPS/TLS for secure network communication. This is not non-exempt encryption.

The `ITSAppUsesNonExemptEncryption` key is included in the iOS `Info.plist` file and is set to `false`.

## Third-Party Services

The app may communicate with the following services over standard HTTPS/TLS:

- Supabase, for announcements and media storage
- YouTube, for video/live-stream content
- Darul Ummah website links
- GitHub Pages, for the privacy policy

The app relies on standard operating system and library-provided transport security for these connections.

## Declaration

To the best of our knowledge, Darul Ummah Shadwell does not use non-exempt encryption and does not require additional encryption export compliance documentation beyond declaring `ITSAppUsesNonExemptEncryption` as `false`.
