# Testing and compatibility

## Running tests

    npm test                                  # unit and protocol tests
    RENNARI_PERL_DIR=/path/to/perl npm test   # also runs Perl integration tests

Without `RENNARI_PERL_DIR` the integration tests are skipped.

## Coverage

| Area | Unit (fake transport) | Perl server |
|---|---|---|
| Frame encoding, decoding, validation | Yes | Fixtures from the Perl implementation |
| MessagePack and JSON | Yes | MessagePack only |
| Namespaces | Yes | Yes |
| Acknowledgements and retries | Yes | Yes |
| Reconnection | Yes | Disconnect only |
| Session recovery | Resume frames | Yes |
| Header authentication | Forwarding only | Manual test only |
| First-message auth (`auth` option) | Yes | Not tested |

## Server compatibility

| Server | Status |
|---|---|
| Perl | Integration tests |
| Rust | Planned (But worked) |
| JavaScript | Planned (But worked) |
| Golang | Planned (But worked) |
| Python | Planned (But worked) |
| Java | Planned (But worked) |