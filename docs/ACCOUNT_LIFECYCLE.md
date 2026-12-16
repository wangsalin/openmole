# Account Lifecycle

OpenMole includes self-service password recovery and email verification for
administrator and tenant accounts.

## Flows

| Flow | Public endpoint | Admin endpoint |
| --- | --- | --- |
| Request password reset | `POST /auth/password/forgot` | - |
| Reset password | `POST /auth/password/reset` | - |
| Verify email | `POST /auth/email/verify` | - |
| Resend own verification email | `POST /auth/email/resend` | - |
| Resend another user's verification email | - | `POST /admin/v1/users/:id/email-verification` |

The browser routes are `#/auth/forgot-password`,
`#/auth/reset-password?token=...`, and
`#/auth/verify-email?token=...`.

## Security Properties

- Reset and verification tokens contain 256 bits of random data.
- Only SHA-256 token hashes are stored in PostgreSQL.
- Tokens expire, are single-use, and are invalidated when the account email,
  password, status, or deletion state changes.
- Password reset increments `authVersion`, revokes all user sessions, clears
  login lockout state, and invalidates pending MFA, OAuth, reset, and email
  verification records.
- Forgot-password responses do not reveal whether an account exists.
- Public reset and verification endpoints have IP-based rate limits. Resend
  operations are limited by the authenticated account or client IP.
- Email links never contain credentials other than the one-time action token.
- Audit records contain delivery transport, outcome, and expiry metadata. They
  never contain the raw token or password.

## Email Delivery

Development defaults to a filesystem outbox when `SMTP_HOST` is empty. Messages
are written to `MAIL_OUTBOX_DIR` with owner-only permissions and the directory
is ignored by Git.

Production requires:

```dotenv
NODE_ENV=production
ADMIN_WEB_URL=https://admin.example.com
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=...
SMTP_PASSWORD=...
MAIL_FROM="OpenMole <no-reply@example.com>"
```

Set `SMTP_USER` and `SMTP_PASSWORD` together or leave both empty. SMTP TLS
certificate verification is enabled. Connection, greeting, and socket timeouts
are bounded by `SMTP_CONNECTION_TIMEOUT_MS`, `SMTP_GREETING_TIMEOUT_MS`, and
`SMTP_SOCKET_TIMEOUT_MS`.

If production SMTP or `ADMIN_WEB_URL` is missing, account-email delivery fails
closed with a stable service error. Existing users and administrator sessions
remain available, but password recovery and verification email delivery cannot
start.

## Expiry

- `PASSWORD_RESET_TTL_MINUTES` defaults to 30 and is constrained to 5-240.
- `EMAIL_VERIFICATION_TTL_HOURS` defaults to 24 and is constrained to 1-168.

## Operational Checks

1. Confirm `ADMIN_WEB_URL` matches the externally reachable admin origin.
2. Send a reset request for a controlled account and verify the email link.
3. Confirm the link opens the correct route behind the configured proxy.
4. Confirm the token cannot be reused.
5. Confirm all existing sessions are revoked after password reset.
6. Inspect the audit log for `auth.password_reset.requested`,
   `auth.password_reset.succeeded`, `auth.email.verification.requested`, and
   `auth.email.verified`.

The project intentionally does not include SMS OTP. Refresh-token rotation is
implemented, and the bundled Admin client stores its refresh credential only
in an HttpOnly cookie.
