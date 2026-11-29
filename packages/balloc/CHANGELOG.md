# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.1] - 2026-11-29

### Fixed
- Standardized allocation capacities and limits on element counts. `alloc()` now uses the same unit as `realloc()`, `length()`, and `occupied()`.
- Converted element counts to byte lengths only when creating backing `ArrayBuffer` instances.
- Corrected cloning and deserialization to pass element capacities to `alloc()`.
- Corrected API declarations, migration guidance, and allocation tests to use element units consistently.

### Compatibility
- `byteSize()` remains an explicitly named diagnostic that reports the backing buffer's physical length in bytes; it is not an allocation-capacity argument.

## [2.0.0] - 2026-11-29

### Added
- Independent memory blocks backed by their own `ArrayBuffer` instances.
- Numeric block handles managed by an allocator-local registry.
- Per-block capacity and occupancy tracking.
- `byteSize()` for querying a block's physical size in bytes.
- `fillAll()` for filling a block and setting its occupancy to full capacity.
- `shrink()` for reducing a block's capacity to fit its occupied elements.
- `loadData(adapter)` for synchronous ingestion through the `FormatAdapter` contract.

### Changed
- Replaced the shared-heap architecture with independently allocated typed-array blocks.
- Changed the constructor to `new Balloc(maxByteSize, defaultBucketType)`. The first argument is now the maximum permitted size of an individual allocation; it no longer preallocates a shared heap.
- Changed `alloc(size, bucketType)` to interpret `size` in bytes. The requested size must be aligned to the selected element width and remain below `maxByteSize`; capacity is no longer rounded to a power of two.
- Kept explicit `realloc(handler, newSize)` sizes in elements. When omitted, the new capacity is twice the current element capacity, subject to the allocation limit.
- Changed `fill()` to preserve the greater of the previous occupancy and the requested range end. Use `fillAll()` when the entire block must become occupied.
- Changed `copy()` to return the destination block's typed-array view rather than a `Uint8Array` view over a shared heap.
- Defined `clone()` to copy the complete typed array, including unoccupied slots, while preserving occupancy and bucket type.
- Changed `swap()` to exchange the block objects associated with the supplied handles.
- Reworked `dump()` and `load()` around the version 2 CBOR envelope, which records bucket type, capacity, occupancy, and the occupied typed-array payload.

### Removed
- Shared `dataBus` and `controlBus` storage, block headers, and heap-pointer-based allocation.
- Shared-heap bump allocation, region recycling, and compaction.
- `gc()`, `recycleCount()`, `recycleBytes`, `allocatedBytes`, `unallocatedBytes`, and `fragmentationRatio`.
- Public reliance on internal heap, pointer, and header-management structures.

### Breaking changes
- Version 2.0.0 is not backward-compatible with 1.x and is not a drop-in replacement.
- Applications must convert `alloc()` arguments from element counts to byte sizes and review constructor arguments, capacity assumptions, and block lifecycle handling.
- Applications that use removed heap-management APIs or internal storage structures must be adapted to the block-oriented API.
- Version 1.x serialized data is not directly compatible with the version 2 CBOR format. Decode legacy data with the corresponding 1.x release and re-encode it using 2.0.0.
- See the [migration guide](docs/MIGRATION%20%E2%80%94%20balloc.en.md) for the required porting steps.

## [1.4.0] - 2026-11-23

### Added
- Added the `loadData(adapter)` method and the `FormatAdapter` ingestion contract.

### Changed
- Refactored `withView()`.
- Deprecated `assertNotBorrowed()`.

## [1.3.1] - 2026-11-19

### Added
- Added the `borrowed` field to the internal `Metadata` structure.

### Changed
- `extractMetadata()` now decodes the `borrowed` flag.
- Refactored `withView()` from a multi-pass to a single-pass borrow algorithm.

## [1.3.0] - 2026-11-19

### Added
- `shrink()` method ([#5](https://github.com/AugustoVasques75/balloc/issues/5)).

### Changed
- `withView()` now supports multiple blocks ([#6](https://github.com/AugustoVasques75/balloc/issues/6)).

### Fixed
- Removed extraneous sections from API documentation.

## [1.2.0]

### Added
- `withView()` method ([#3](https://github.com/AugustoVasques75/balloc/issues/3)).
- `indexOf()` method ([#1](https://github.com/AugustoVasques75/balloc/issues/1)).
- `lastIndexOf()` method.
- `isFull()` method ([#2](https://github.com/AugustoVasques75/balloc/issues/2)).

### Fixed
- Duplicate memory allocation in constructor ([#4](https://github.com/AugustoVasques75/balloc/issues/4)).
- Typos in documentation.
