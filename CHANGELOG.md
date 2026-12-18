<!--
Copyright 2023 Amazon.com, Inc. or its affiliates. All Rights Reserved.
Licensed under the Apache License, Version 2.0 (the "License").
You may not use this file except in compliance with the License.
A copy of the License is located at

http://www.apache.org/licenses/LICENSE-2.0

or in the "license" file accompanying this file. This file is distributed
on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either
express or implied. See the License for the specific language governing
permissions and limitations under the License.
-->

# amazon-neptune-for-graphql CHANGELOG

## Release v2.2.2

### Improvements

* Updated dependencies to resolve `npm audit` advisories in the CLI and the Apollo Server and AppSync HTTP Lambda templates

### Bug Fixes

* Rejected Gremlin `@graphQuery` argument placeholders embedded in a string literal (for example `'K$code'` or `'airport-$id'`), which could not be substituted consistently, reporting them at generation time and in the generated resolver
* Fixed Gremlin `@graphQuery` results with string values containing a double quote producing invalid JSON
* Fixed a Gremlin `@graphQuery` returning an empty result set throwing instead of resolving the field to null
* Fixed the AppSync Lambda templates logging requests when `LOGGING_ENABLED` was set to the string `"false"`

## Release v2.2.1
### Bug Fixes
* Fixed Gremlin `@graphQuery` statements with a double-quoted argument placeholder not resolving consistently with single-quoted placeholders ([#188](https://github.com/aws/amazon-neptune-for-graphql/pull/188))

## Release v2.2.0

### Improvements

* Updated dependencies across the CLI, the Lambda and Apollo Server
  templates, and the test package, including the AWS SDK, Apollo Server,
  `graphql` and `axios` ([#187](https://github.com/aws/amazon-neptune-for-graphql/pull/187))
* Regenerated the third-party licenses file to match the updated
  dependencies ([#187](https://github.com/aws/amazon-neptune-for-graphql/pull/187))

### Bug Fixes

* Fixed queries failing on Neptune Analytics pipelines that use the SDK
  resolver ([#187](https://github.com/aws/amazon-neptune-for-graphql/pull/187))
* Fixed `@graphQuery` Gremlin statements with arguments returning an error ([#186](https://github.com/aws/amazon-neptune-for-graphql/pull/186))

## Release v2.1.0

### Features

* Added `addType` action in schema changes file for custom type
  definitions ([#163](https://github.com/aws/amazon-neptune-for-graphql/pull/163))

### Improvements

* Upgraded Lambda runtime to
  nodejs22.x ([#164](https://github.com/aws/amazon-neptune-for-graphql/pull/164))
* Upgraded dependencies: AWS SDK, Axios, Apollo
  Server ([#144](https://github.com/aws/amazon-neptune-for-graphql/pull/144), [#160](https://github.com/aws/amazon-neptune-for-graphql/pull/160), [#161](https://github.com/aws/amazon-neptune-for-graphql/pull/161))
* Added unit tests for pipeline creation/removal, CDK generation, and
  schema changes ([#157](https://github.com/aws/amazon-neptune-for-graphql/pull/157), [#162](https://github.com/aws/amazon-neptune-for-graphql/pull/162), [#163](https://github.com/aws/amazon-neptune-for-graphql/pull/163))

### Bug Fixes

* Fixed Lambda missing VPC configuration when Neptune DB is used with
  IAM auth ([#157](https://github.com/aws/amazon-neptune-for-graphql/pull/157))
* Fixed `remove` action prefix matching — `desc` no longer removes
  `desc2` ([#162](https://github.com/aws/amazon-neptune-for-graphql/pull/162))
* Fixed missing error handling for malformed
  `--input-schema-changes-file` ([#163](https://github.com/aws/amazon-neptune-for-graphql/pull/163))

## Release v2.0.0

### Features

* Support output of zip package of Apollo Server
  artifacts ([#70](https://github.com/aws/amazon-neptune-for-graphql/pull/70), [#72](https://github.com/aws/amazon-neptune-for-graphql/pull/72), [#73](https://github.com/aws/amazon-neptune-for-graphql/pull/73), [#75](https://github.com/aws/amazon-neptune-for-graphql/pull/75), [#76](https://github.com/aws/amazon-neptune-for-graphql/pull/76))
* Allow filtering using string comparison operators `eq`, `contains`,
  `startsWith`,
  `endsWith` ([#100](https://github.com/aws/amazon-neptune-for-graphql/pull/100))
* Added pagination support through the addition of an `offset` argument in query
  options which can be used in combination with the existing
  `limit` ([#102](https://github.com/aws/amazon-neptune-for-graphql/pull/102))
* Added support for queries with
  sorting ([#105](https://github.com/aws/amazon-neptune-for-graphql/pull/105))
* Added options to prefix query and mutation names ([#120](https://github.com/aws/amazon-neptune-for-graphql/pull/120))

### Improvements

* Increased graphdb.js test coverage using sample
  data ([#53](https://github.com/aws/amazon-neptune-for-graphql/pull/53))
* Saved the neptune schema to file early so that it can be used for
  troubleshooting ([#56](https://github.com/aws/amazon-neptune-for-graphql/pull/56))
* Alias edges with same label as a
  node ([#57](https://github.com/aws/amazon-neptune-for-graphql/pull/57))
* Cap concurrent requests to get Neptune
  schema ([#58](https://github.com/aws/amazon-neptune-for-graphql/pull/58))
* Honour @id directive on type
  fields ([#60](https://github.com/aws/amazon-neptune-for-graphql/pull/60))
* Changed lambda template to use ECMAScripts
  modules ([#68](https://github.com/aws/amazon-neptune-for-graphql/pull/68))
* Add template file missing from
  packaging ([#71](https://github.com/aws/amazon-neptune-for-graphql/pull/71))
* Separated graphQL schema from resolver
  template ([#79](https://github.com/aws/amazon-neptune-for-graphql/pull/79))
* Added unit tests for resolver and moved resolver integration tests to be unit
  tests ([#83](https://github.com/aws/amazon-neptune-for-graphql/pull/83))
* Set limit on the expensive query which is retrieving distinct to and from
  labels for
  edges ([#89](https://github.com/aws/amazon-neptune-for-graphql/pull/89))
* Added distinct input types for create and update
  mutations ([#93](https://github.com/aws/amazon-neptune-for-graphql/pull/93))
* Enabled mutations for the Apollo
  Server ([#98](https://github.com/aws/amazon-neptune-for-graphql/pull/98))
* Refactored integration tests to be less vulnerable to resolver logic
  changes ([#99](https://github.com/aws/amazon-neptune-for-graphql/pull/99))
* Enabled usage of query fragments with Apollo
  Server ([#103](https://github.com/aws/amazon-neptune-for-graphql/pull/103))
* Compressed resolver schema file and moved schema initialization outside of
  event handlers to improve
  performance ([#111](https://github.com/aws/amazon-neptune-for-graphql/pull/111))
* Updated and proofread outdated
  documentation ([#107](https://github.com/aws/amazon-neptune-for-graphql/pull/107), [#112](https://github.com/aws/amazon-neptune-for-graphql/pull/112))
* Fixed integration tests such that they are successful when executed against a
  neptune analytics graph and added testing
  documentation ([#113](https://github.com/aws/amazon-neptune-for-graphql/pull/113))
* Updated query and mutation names to be less graph-specific ([#124](https://github.com/aws/amazon-neptune-for-graphql/pull/124))
* Improved API error message for failed requests ([#129](https://github.com/aws/amazon-neptune-for-graphql/pull/129)) 
* Documented custom query to filter nodes by connected nodes'
  properties ([#130](https://github.com/aws/amazon-neptune-for-graphql/pull/130))
* Improved error messaging if query field or selection field types cannot be
  determined ([#132](https://github.com/aws/amazon-neptune-for-graphql/pull/132))
* Allow credentials to be refreshed at Apollo runtime by passing the credential
  provider to the
  interceptor  ([#134](https://github.com/aws/amazon-neptune-for-graphql/pull/134))
* Added manually executed query integration test suites for App Sync and
  Apollo ([#138](https://github.com/aws/amazon-neptune-for-graphql/pull/138))

### Bug Fixes

* Don't cast integers to floats in Neptune
  schema ([#62](https://github.com/aws/amazon-neptune-for-graphql/pull/62))
* Fix query from AppSync with an empty filter
  object ([#61](https://github.com/aws/amazon-neptune-for-graphql/pull/61))
* Retain numeric parameter value type when creating open cypher
  query ([#63](https://github.com/aws/amazon-neptune-for-graphql/pull/63))
* Fixed bug with ID argument type conversion and added Apollo arguments to help
  menu ([#74](https://github.com/aws/amazon-neptune-for-graphql/pull/74))
* Upgraded axios and babel versions to fix security
  warnings ([#90](https://github.com/aws/amazon-neptune-for-graphql/pull/90))
* Fixed failing integration test by excluding `node_modules` from Apollo
  zip ([#94](https://github.com/aws/amazon-neptune-for-graphql/pull/94))
* Fixed enum types in schema to be included in input
  types ([#95](https://github.com/aws/amazon-neptune-for-graphql/pull/95))
* Fixed bug where id fields without @id directives are not accounted
  for ([#96](https://github.com/aws/amazon-neptune-for-graphql/pull/96))
* Fixed custom scalar types in schema to be included in input
  types ([#97](https://github.com/aws/amazon-neptune-for-graphql/pull/97))
* Fixed queries generated from an input schema which retrieve an array to have
  an option parameter with
  limit ([#97](https://github.com/aws/amazon-neptune-for-graphql/pull/97))
* Fixed nested edge subqueries to return an empty array if no results were
  found ([#100](https://github.com/aws/amazon-neptune-for-graphql/pull/100))
* Fixed usage of variables with nested edge
  subqueries ([#100](https://github.com/aws/amazon-neptune-for-graphql/pull/100))
* Fixed cdk output file to contain previously missing files that were necessary
  to execute the lambda
  resolver ([#106](https://github.com/aws/amazon-neptune-for-graphql/pull/106))
* Fixed resolution of nested variables in selection set
  arguments ([#108](https://github.com/aws/amazon-neptune-for-graphql/pull/108))
* Changed resolver to use `graphql` `parse` instead of `graphql-tag` `gql` to
  avoid stale values due to
  caching ([#109](https://github.com/aws/amazon-neptune-for-graphql/pull/109))
* Fixed nested edge subqueries with sorting to pass the edge variable so that it
  can be referenced further in the
  query ([#114](https://github.com/aws/amazon-neptune-for-graphql/pull/114))
* Fixed Apollo template to reference `graphql` `parse` instead of `graphql-tag`
  `gql` ([#116](https://github.com/aws/amazon-neptune-for-graphql/pull/116))
* Fixed deployment of AWS resources if a pipeline name is not provided as an
  input option ([#117](https://github.com/aws/amazon-neptune-for-graphql/pull/117))
* Fixed invalid schema generation when AWS AppSync scalar types are used in 
  an input schema ([#118](https://github.com/aws/amazon-neptune-for-graphql/pull/118))
* Fixed duplicated nodes and edges from nodes with 
  multi-labels ([#125](https://github.com/aws/amazon-neptune-for-graphql/pull/125))
* Updated Apollo subgraph to allow use of Federation 2 features.
  ([#126](https://github.com/aws/amazon-neptune-for-graphql/pull/126))
* Accommodated for special characters in edge labels to ensure proper Cypher
  translation ([#127](https://github.com/aws/amazon-neptune-for-graphql/pull/127))
* Accommodated for non-nullable IDs in resolver for input types ([#137](https://github.com/aws/amazon-neptune-for-graphql/pull/137))