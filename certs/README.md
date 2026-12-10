# certs

`supabase-pooler.pem` is Supabase's published root certificate (`Supabase Root 2021 CA`, their
`prod-ca-2021.crt`). It is a public CA certificate and holds no private key or other secret.
`scripts/probe-dbauth.ts` pins it as the TLS `ca` for the database pooler connection, because that root
is not in Node's bundle. `scripts/probe-dbauth.test.ts` watches its expiry.
