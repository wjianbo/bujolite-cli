# Mobile sync reference fixture

`mobile-github-sync.cjs` is an unchanged copy of `github-sync.js` from
`wjianbo/bujolite` main commit `d128585bf05364f8ba64eb3e60ce0c6ca3dcba65`,
retrieved with `git show origin/main:github-sync.js` on 2026-12-04.
Source: https://github.com/wjianbo/bujolite/blob/d128585bf05364f8ba64eb3e60ce0c6ca3dcba65/github-sync.js

It is test-only reference evidence for R14, not a second runtime implementation.
It verifies interoperability with a fixed mobile revision without requiring Expo,
network credentials, a device, or a user's notes. Update this fixture only after
reviewing the mobile protocol changes. Both projects use the MIT license.
