# Tomny Connector OAuth — publisher registration and release provisioning

## Scope and current status

The desktop release supports a Tomny-owned Google Workspace **Desktop app** OAuth client provisioned by the publisher. This is separate from the Google/Gemini model-provider client, Supabase sign-in and any personal-mode client. A valid format is not proof of provider registration, agentic designation, verification or approval.

Five catalog connectors share this client: Gmail, Drive, Calendar, People/Contacts and Sheets. Each account still grants only the scopes selected for its connector. Other providers have distinct registration and approval requirements; no claim that one Google client covers them.

## Publisher steps (one-time; not per end user)

Official guide: https://developers.google.com/workspace/guides/configure-mcp-servers/#enable_the_mcp_services

1. In the Google Cloud console, select a Tomny-owned project. Do NOT choose personal mode for a multi-user release.
2. Enable Gmail, Drive, Calendar and Sheets MCP services (gmailmcp.googleapis.com, drivemcp.googleapis.com, calendarmcp.googleapis.com, sheetsmcp.googleapis.com) and People API (people.googleapis.com).
3. Enable the corresponding product APIs (gmail.googleapis.com, drive.googleapis.com, calendar-json.googleapis.com, sheets.googleapis.com, people.googleapis.com).
4. Google Auth Platform: Branding, Audience (External for a public consumer app), Data Access. Provide the actual Tomny name, contact, verified website/privacy policy, requested scopes, and approved test users while testing.
5. Create a separate OAuth client, type Desktop app, name Tomny Connectors, with Use this client for an AI-powered agent selected. Download its Desktop credentials JSON. Keep it outside the repository. Do not supply a confidential Web client, service-account key, user access token or refresh token.
6. Complete Google verification/approval appropriate to the requested sensitive/restricted scopes and publishing audience before representing the release as available to all users.

On Windows, the publisher can run `node scripts/provisionDesktopOAuth.js --local <desktop-client-json>` once. This validates and saves only the native client configuration under `%LOCALAPPDATA%/TomnyPublisher`, outside the repository. Development and local packaging can load it even from an old terminal; packaged end-user installations only use their own release resource. Explicit credential file configuration takes precedence.

For development, set TOMNY_GOOGLE_DESKTOP_CLIENT_FILE to the downloaded JSON path in the environment before starting Tomny. In the publisher's packaging environment, set the same path and TOMNY_REQUIRE_OFFICIAL_GOOGLE_OAUTH=1 to require it at release time. afterPack validates the Google Desktop format and writes only the native client configuration to resources/tomny-oauth-desktop.json. No secrets are printed; no OAuth user tokens or unrelated credentials are packaged. Packaged apps read the installed resource directly, without needing environment variables on user machines.

Desktop credentials are inherently inspectable in distributed applications; PKCE protects the authorization code flow. This is **not** a confidential web OAuth architecture. Future cloud/web/iOS clients must use their appropriate registered application types and server-side handling of confidential credentials. Do not use web or model-provider credentials for this desktop route.

## Acceptance

- Click Connect on a Google provider, launch the system browser, check publisher branding and scopes; explicitly authorize; local loopback callback validates state and PKCE; exchange code and save account tokens in the encrypted local vault.
- Google allows unauthenticated tools/list; it does not establish successful account authorization. The native probe now requires a local valid Google access token. Validate real authorized read calls and provider-required confirmations separately.
- Change access without asking for client credentials again; reconnect if consent is rejected or scope is absent.
- Cancel/timeout and retry; disconnect removes account credentials; test expired-token refresh.
- Test with the publisher's own authorized account first and with a second permitted test account before public release.
- Owner registration, approval, real provider authentication and desktop build are not yet evidenced.

Other providers: use supported dynamic registration or provider-specific approved/registered clients and exact callback rules. Never borrow another client's identity or use fictitious credentials. Keep the 50-service acceptance ledger in connector-capability-parity.md.
