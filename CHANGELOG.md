# Changelog

## [0.2.0](https://github.com/lucawalz/crinkle/compare/v0.1.0...v0.2.0) (2026-12-27)


### Features

* **site:** browse memories by jar and recover notes from the bin ([5d235e6](https://github.com/lucawalz/crinkle/commit/5d235e6192e617526826c4b7eebce7bcb0bcf81c))
* **site:** pick the right movie or series while typing ([7abefeb](https://github.com/lucawalz/crinkle/commit/7abefebf4c903e22c80555e2ce4164bc72ef420c))
* **web:** keep done notes as memories and recover binned ones ([e25bd85](https://github.com/lucawalz/crinkle/commit/e25bd857e3d83f3b0de0a75644ce6df87cb1ac50))
* **web:** match movies and series with titles from tmdb ([ca8d480](https://github.com/lucawalz/crinkle/commit/ca8d480f867baf22579e474854a4874a48dfe40d))


### Bug Fixes

* refuse settling a note the other person has just changed ([043466b](https://github.com/lucawalz/crinkle/commit/043466bea20c85796a9d94794481c030feb96ef3))
* **site:** draw a note without any crinkling sound ([d77f2ec](https://github.com/lucawalz/crinkle/commit/d77f2ec4d7521d055ff55112cc658e7523679b4f))
* **site:** let people replace a wrongly picked match ([bbdc470](https://github.com/lucawalz/crinkle/commit/bbdc470279b702d5a0716061dcc47b9a006d95b3))
* **web:** keep a picked title while tmdb is unreachable ([4d3e2ec](https://github.com/lucawalz/crinkle/commit/4d3e2ecb491a7019ddf13d095eff724edb174f23))

## 0.1.0 (2026-12-27)


### Features

* serve the api and embedded site from one program ([1383473](https://github.com/lucawalz/crinkle/commit/13834732b4b8cdb1a0e4f98e20bd44869f915d12))
* **site:** add the sign-in page in german and english ([a239c62](https://github.com/lucawalz/crinkle/commit/a239c62c6dabbd106c62eab93fd72f8c0a2cc484))
* **site:** pull a paper ball from the jar and unfold it ([8394ce6](https://github.com/lucawalz/crinkle/commit/8394ce6376371442c79721777e6fb89b831e85d8))
* **site:** show the shelf and the movies jar with shared notes ([b8be8f3](https://github.com/lucawalz/crinkle/commit/b8be8f318f0b3875de953ad83c35a8d25d6f4667))
* **web:** add, list and edit notes in the movies jar ([9aa437c](https://github.com/lucawalz/crinkle/commit/9aa437cf07277d1361f1b52c109395693153ec01))
* **web:** draw a random note and settle the open one ([3271117](https://github.com/lucawalz/crinkle/commit/327111737cb6b430b62d2bdc570731a85442b19a))
* **web:** sign allowlisted people in through google with revocable sessions ([a982457](https://github.com/lucawalz/crinkle/commit/a982457482e36b0ef6fda1370c2c2f6927a924df))


### Bug Fixes

* **site:** keep a draw going through refreshes and lost graphics ([f757fb0](https://github.com/lucawalz/crinkle/commit/f757fb077c4b368c2d5e96e3cea3655a722afd6b))
* **site:** keep typed text and new notes when connections are slow ([6c86e38](https://github.com/lucawalz/crinkle/commit/6c86e38583d8e69c3b6ee62310f4e1f49b86d21d))
* **web:** draw again when the picked note was just settled ([ebebfa8](https://github.com/lucawalz/crinkle/commit/ebebfa81927da80268a98e3d8bad12d25602c82c))
* **web:** end removed sessions at start and check the public address ([82b6fa9](https://github.com/lucawalz/crinkle/commit/82b6fa901eb736088fbf617ca1cf5cf53157a214))
* **web:** report why the database stayed unreachable at start ([fe44e80](https://github.com/lucawalz/crinkle/commit/fe44e80131f8dc0c46b70a6bcc575e2682753e12))
* **web:** wait for the database at start instead of exiting ([7c85dd9](https://github.com/lucawalz/crinkle/commit/7c85dd92fc1a26c46e4d8a43594315dd2fd05bde))
