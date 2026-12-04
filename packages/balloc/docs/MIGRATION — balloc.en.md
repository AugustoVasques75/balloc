# Migration Guide: Balloc 1.x to 2.0.0

## 1. Scope and compatibility

Balloc 2.0.0 is a redesign of the allocator's storage model. It is not a drop-in replacement for 1.x. Existing applications must be adapted and tested; changing the package version alone is insufficient.

This guide compares the 1.4.0 implementation with the 2.0.0 public API. The 1.x line contains multiple releases, so verify behavior against the exact version deployed by your application before applying the examples.

The main migration tasks are:

1. Replace assumptions about a shared heap with independent block storage.
2. Revisit constructor arguments and allocation size units.
3. Update code that reads allocator internals or heap diagnostics.
4. Review block operations whose semantics or return values changed.
5. Treat serialized data as a format migration, not as a transparent upgrade.

## 2. Architectural changes

| Concern | 1.x | 2.0.0 |
|---|---|---|
| Data storage | One allocator-managed `dataBus` shared by blocks. | Each block owns an independent `ArrayBuffer`. |
| Metadata | Separate `controlBus` with block headers. | Per-block records held by the allocator instance. |
| Allocation | Bump allocation from the shared heap, with power-of-two block capacities. | A new `ArrayBuffer` is allocated for each block. |
| Reuse | Freed regions and headers can be recycled. | Freed handles are invalidated and never reused. |
| Compaction | `gc()` compacts live regions in the shared heap. | No shared heap or compaction operation exists. |
| Handle | Encodes an 11-bit generation and a 32-bit header address. | Monotonically increasing numeric identifier in the unsigned 32-bit range. |
| Block capacity | Rounded to a power of two in elements. | Exactly the requested number of elements. |

In 1.x, a block was a region inside allocator-owned storage. In 2.0.0, a block is an independently allocated typed view over its own buffer. Operations that previously depended on moving, recycling, or compacting regions must be redesigned around the lifetime of each block.

Do not persist handles as durable identifiers. In both models, handles belong to an allocator instance and are not a portable representation of block contents. In 2.0.0, a freed handle is not reassigned to a later allocation.

## 3. Constructor migration

The constructor signature changed:

```js
// 1.x
const memory = new Balloc(size, bucketSize, metadataSize);

// 2.0.0
const memory = new Balloc(maxSize, defaultBucketType);
```

| Argument | 1.x meaning | 2.0.0 meaning |
|---|---|---|
| First | Initial `dataBus` capacity in bytes; default `65535`. | Upper bound used to validate allocation capacities in elements; default `0x80000000`. |
| Second | Required allocator-wide element type; default `"32u"`. | Optional fixed bucket type; default `null`. When set, it overrides the `bucketType` passed to `alloc()` and requires restored blocks to use the same type. When `null`, each `alloc()` call defaults to `"32u"` and may select another type. |
| Third | Initial `controlBus` capacity in bytes; default `1024`. | Removed. |

The first argument is particularly important: a value that limited the initial heap in 1.x now limits individual allocation requests in 2.0.0. It no longer preallocates a shared heap. Do not carry the old value forward without deciding what maximum block size the application actually needs.

The second argument remains a bucket identifier. When non-null, it fixes the bucket type for the allocator instance, overriding any `bucketType` passed to `alloc()` and requiring `load()` to restore blocks with the same type. When `null`, each allocation can select its own type (defaulting to `"32u"`).

**Compatibility note:** In Balloc 1.x, `bucketSize` defined a single element type for the allocator. In 2.0.0, the same constraint can be preserved by setting `bucketSize` in the constructor. All allocated and restored blocks must then use that type. If `bucketSize` is `null`, each allocation can use a different type.

Example:

```js
// 1.x: allocator-wide Uint16 elements; initial data and metadata buffers.
const memory = new Balloc(65535, "16u", 1024);
const handler = memory.alloc(100); // requested element count

// 2.0.0: optional default type; alloc() size is in elements.
const memory = new Balloc(0x80000000, "16u");
const handler = memory.alloc(100); // 100 Uint16 elements
```

If the application previously relied on one fixed type, setting the second constructor argument in 2.0.0 preserves that policy. If the application needs mixed element types, leave it null and pass a type to each allocation.

## 4. Allocation size units

This is a source of silent migration errors.

- In 1.x, `alloc(size)` takes a minimum **number of elements**. The allocator rounds capacity up to a power of two.
- In 2.0.0, `alloc(size, bucketType)` takes a **number of elements**. The size must be a safe integer, at least 2, and below the configured maximum. The requested element count is the exact block capacity; byte conversion occurs internally.

For example, allocating 100 elements of `"32u"` in 1.x requested 100 elements and reserved a power-of-two capacity of 128 elements. In 2.0.0, the equivalent initial capacity is 100 elements (400 bytes):

```js
// 1.x
const handler = memory.alloc(100); // 100 requested elements; capacity rounded up

// 2.0.0
const handler = memory.alloc(100, "32u");
// 100 elements; the allocator reserves 400 bytes
```

The default allocation is 16 elements, with `"32u"` as the default element type.

A useful conversion for a fixed element count is:

```js
const handler = memory.alloc(elementCount, bucketType);
```

The requested element count must remain below `maxSize`; no alignment conversion is required.

## 5. Block lifecycle and resizing

The lifecycle methods remain recognizable, but their storage effects differ.

| Operation | Migration notes |
|---|---|
| `alloc()` | Keep the requested capacity in elements; select the required bucket type. |
| `realloc(handler)` | In 1.x, capacity doubled by one power-of-two step. In 2.0.0, omitted `newSize` doubles element capacity; an explicit `newSize` is the requested capacity in **elements**, not bytes. |
| `shrink(handler)` | Both versions reduce capacity based on occupancy. In 2.0.0, a new buffer is allocated and occupied elements are copied; there is no released region to recycle. |
| `free(handler)` | Both invalidate the handle. In 2.0.0, the block registry entry is removed and that numeric handle is never reused. |

In 2.0.0, `realloc()` and `shrink()` replace the block's backing buffer. Any previously obtained direct view of the old buffer must not be treated as a live view of the resized block. Use `withView()` for scoped access and do not retain borrowed views after its callback returns.

Example of explicit resizing in 2.0.0:

```js
const handler = memory.alloc(16, "32u"); // 16 elements
memory.put(handler, [10, 20, 30, 40]);
memory.realloc(handler, 32);             // 32 elements
memory.shrink(handler);                  // capacity based on occupancy
memory.free(handler);
```

## 6. Data access and operation semantics

Most stack, queue, indexed, and bulk method names remain available. That does not guarantee identical behavior. Review code that depends on return types, capacity, occupancy, or the exact region affected.

### Important differences

- `length(handler)` continues to report capacity in elements, not bytes.
- `byteSize(handler)` reports physical capacity in bytes.
- `occupied(handler)` reports the logical occupied element count.
- `pick(handler)` returns a copy of the occupied prefix; it is not a live view.
- `withView(...handlers, callback)` provides scoped zero-copy views of occupied prefixes. Do not retain or return those views or derived subviews after the callback. The borrow is synchronous; returning a Promise does not extend it.
- `fill(handler, value, start, end)` in 1.x set occupancy to the full capacity after filling, regardless of the selected range. In 2.0.0 occupancy becomes `max(previousOccupancy, end)`. Code that relied on `fill()` to mark the whole block occupied should use `fillAll()`.
- `copy(source, destination, slots)` returns the destination's typed-array view in 2.0.0. The 1.x implementation returned a `Uint8Array` view over the shared data bus. Do not rely on the old return value as a global heap view.
- `clone(handler)` creates independent storage in both versions. In 2.0.0 the clone copies the source typed array, including unoccupied slots, and preserves occupancy and bucket type.
- `swap(source, target)` exchanges the block objects associated with the two handles in 2.0.0. The 1.x implementation exchanged the memory regions described by the headers. Code must not assume that internal storage identity or metadata behaves the same way.

The queue operations `nudge()` and `pull()` remain operations on the occupied prefix. Verify application-specific assumptions about queue ordering and occupancy rather than accessing the underlying buffer directly.

### Example: replacing direct heap access

Code that depended on `dataBus`, `controlBus`, `auxiliary`, `dataPointer`, `controlPointer`, or decoded header metadata is coupled to the 1.x implementation. Those structures are not a supported 2.0.0 access interface.

Use the public block API instead:

```js
// Read a copy of the occupied values.
const values = memory.pick(handler);

// Mutate occupied values without copying, within the callback's lifetime.
memory.withView(handler, view => {
    for (let i = 0; i < view.length; i++) view[i] *= 2;
});
```

## 7. Removed heap management and diagnostics

The following 1.x facilities have no direct 2.0.0 equivalent:

- `gc()`: shared-heap compaction.
- `recycleCount()` and `recycleBytes`: recycled-region counters.
- `allocatedBytes` and `unallocatedBytes`: shared-heap accounting.
- `fragmentationRatio`: shared-heap fragmentation metric.
- Internal heap and metadata helpers such as `grow()`, `headerGrow()`, `recyclePush()`, `recyclePop()`, `extractMetadata()`, and `bakeCookie()`.

Remove calls to these facilities. Do not replace `gc()` with a loop that calls `shrink()` indiscriminately: shrinking is a per-block capacity operation, not heap compaction. If the application needs memory accounting, maintain application-level metrics using the block-level values `byteSize()`, `length()`, and `occupied()`. These values describe live blocks, not a shared heap's fragmentation or unallocated tail.

## 8. Serialization compatibility

Do not assume that serialized data produced by 1.x can be loaded by 2.0.0.

Version 2.0.0 uses a CBOR version 2 envelope containing the bucket type, capacity in elements, occupancy, and a typed-array payload containing only occupied elements. Its `load()` validates that envelope and rejects unsupported versions or incompatible payloads. The 1.x serialization contract is different; existing serialized artifacts must be treated as legacy data.

Migration procedure:

1. Keep a reader or executable environment using the exact 1.x version that produced the data.
2. Decode each legacy artifact with that version.
3. Extract the logical records or occupied typed-array values and their element type.
4. Allocate a corresponding block in 2.0.0, using the element-based `alloc()` argument.
5. Populate the new block and serialize it using 2.0.0 `dump()`.
6. Verify element type, ordering, occupancy, and application-level meaning after round-trip restoration.

Do not attempt to migrate serialized bytes by editing the CBOR envelope manually unless the legacy format is fully specified and independently validated.

## 9. Data-ingestion adapters

The `loadData(adapter)` method remains synchronous and delegates to `adapter.load(allocator)`. The adapter still owns the allocations it creates and must clean them up if ingestion fails. Review adapters for assumptions about constructor-wide element types, allocation units, and access to shared heap internals.

The adapter's return value is passed through unchanged in 2.0.0; it is not validated as a handle.

## 10. Migration checklist

- [ ] Pin the exact 1.x version used by the application and inventory every Balloc call site.
- [ ] Replace the old constructor's initial-heap interpretation with an intentional 2.0.0 maximum-allocation limit.
- [ ] Remove the obsolete third constructor argument.
- [ ] Decide whether to set a constructor-level default bucket type or specify a type per allocation.
- [ ] Keep allocation requests as element counts; byte conversion is internal.
- [ ] Recalculate expected capacities; 2.0.0 does not round allocation capacity to a power of two.
- [ ] Review `realloc()` calls: explicit sizes are element counts in 2.0.0.
- [ ] Replace `fill()` calls that intended full occupancy with `fillAll()`.
- [ ] Remove `gc()`, recycling metrics, and all direct access to heap/header internals.
- [ ] Review any code that retains views across callbacks or resizing operations.
- [ ] Migrate persisted CBOR data through a 1.x decoder and a 2.0.0 re-encoding step.
- [ ] Test capacity, occupancy, element types, Number/BigInt conversions, error handling, and block release.
- [ ] Run integration tests against the actual workload before deploying.

## 11. Final compatibility note

The public method names retained by 2.0.0 are not evidence of behavioral compatibility. The storage architecture, allocation units, handle representation, diagnostics, and serialization contract changed. Treat the upgrade as a deliberate port to a block-oriented allocator and validate application behavior at the data and lifecycle levels.
