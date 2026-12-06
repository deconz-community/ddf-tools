---
"@deconz-community/api-client": patch
---

Query values keep their `:` unencoded, as path segments already did: deCONZ does not decode `%3A`, so `getSensorData` and `getLightData` rejected every `fromtime`.
