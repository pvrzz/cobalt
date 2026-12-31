# Security Policy

## Reporting a Vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.**

Instead, report security issues privately through GitHub Security Advisories:

https://github.com/pvrzz/cobalt/security/advisories/new

Include as much detail as is safe to share:

- Steps to reproduce or a minimal proof of concept
- Affected Cobalt version (for example, `1.0.0`)
- Which component is affected (service worker, content script, filter parser, warning page, logger, options, popup, or offscreen audio)
- Expected vs. actual behavior and potential impact

Please avoid including personal browsing history, API keys, cookies, or tokens in your report.

## Supported Versions

| Version | Supported |
| :--- | :--- |
| 1.0.x | Yes |
| < 1.0.0 | No |

## Scope

In scope for security reports:

- Privilege escalation between webpage content scripts and extension background handlers
- XSS, HTML injection, or CSS injection in extension pages or Shadow DOM overlays
- Unsafe URL redirects or filter-URL SSRF checks
- Leakage of API keys, allowlist entries, user rules, or sensitive data in exports or safe log reports
- Prototype pollution or storage sanitization bypasses

Out of scope:

- False positives or missed domains in third-party community blocklists (please report those directly to the upstream list maintainer)
- Vulnerabilities requiring physical access to an already-unlocked device or browser profile
