---
"@deconz-community/cli": major
---

Move to `@deconz-community/api-client`: `bundle --upload` and `bulk uuid` talk to the store through `@deconz-community/api-client/store`, which replaces `@deconz-community/store-api-client`. Store errors are `ApiError`s.
