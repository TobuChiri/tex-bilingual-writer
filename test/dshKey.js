'use strict'
const assert=require('node:assert/strict')
const {dshKey}=require('../api')
const fake='synthetic_key-123'
assert.equal(dshKey(`version: 1\nrefs:\n  OPENCODE_GO_API_KEY: "${fake}"\n`),fake)
assert.equal(dshKey(`version: 1\nrefs:\n  OPENCODE_GO_API_KEY: ${fake}\n`),fake)
assert.equal(dshKey(`version: 1\nrefs:\n  OPENCODEGO_API_KEY: '${fake}'\n`),fake)
assert.equal(dshKey(`version: 1\nrefs:\n  OPENCODEGO_API_KEY: ${fake}\n`),fake)
assert.equal(dshKey(`version: 1\nrefs:\n  OTHER_KEY: ${fake}\n`),undefined)
assert.equal(dshKey(`version: 1\nrecords:\n  OPENCODE_GO_API_KEY: ${fake}\n`),undefined)
console.log('PASS: DSH credential key parsing supports current and legacy names')
