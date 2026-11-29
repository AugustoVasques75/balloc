You can also get this documentation translated into other languages:

| Language | Link |
|---|---|
| Arabic | [API — balloc.ar.md](./API%20—%20balloc.ar.md) |
| Chinese | [API — balloc.zh.md](./API%20—%20balloc.zh.md) |
| Spanish | [API — balloc.es.md](./API%20—%20balloc.es.md) |
| English | [API — balloc.en.md](./API%20—%20balloc.en.md) |
| Japanese | [API — balloc.jp.md](./API%20—%20balloc.jp.md) |
| Portuguese | [API — balloc.pt.md](./API%20—%20balloc.pt.md) |

# Balloc 2.0.0 — Public API Reference

This document is the method-level reference for the public API of Balloc 2.0.0. It describes the behavior implemented by \`src/en/balloc.mjs\`, including parameter units, return values, validation, mutation rules, borrowing restrictions, and serialization format.

Balloc manages independent typed memory blocks. Each block owns an \`ArrayBuffer\`, has a numeric handle, and tracks physical capacity separately from logical occupancy.

## API map

| Area | Public members |
|---|---|
| Construction | \`Balloc()\` |
| Block lifecycle | \`alloc()\`, \`realloc()\`, \`shrink()\`, \`free()\` |
| Capacity and occupancy | \`length()\`, \`occupied()\`, \`byteSize()\`, \`isFull()\` |
| Stack | \`push()\`, \`pop()\`, \`peek()\` |
| Queue | \`nudge()\`, \`pull()\`, \`head()\` |
| Indexed access and search | \`get()\`, \`set()\`, \`has()\`, \`indexOf()\`, \`lastIndexOf()\` |
| Bulk data operations | \`clear()\`, \`fill()\`, \`fillAll()\`, \`put()\`, \`pick()\` |
| Scoped views | \`withView()\` |
| Inter-block operations | \`copy()\`, \`copyWithin()\`, \`append()\`, \`clone()\`, \`swap()\` |
| Serialization | \`dump()\`, \`load()\` |
| Data adapters | \`loadData()\` |

## 1. Construction

### \`new Balloc(size = null, bucketSize = null)\`

Creates an allocator instance. The constructor stores the allocation-size limit and an optional default element type. It does not allocate a shared heap or preallocate block storage; each call to \`alloc()\` creates a separate \`ArrayBuffer\`.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`size\` | \`number \| null\` | \`null\` | Maximum permitted allocation size, in bytes. \`null\` is normalized to \`0x80000000\`. |
| \`bucketSize\` | \`BucketType \| null\` | \`null\` | Optional default type for all blocks allocated by this instance. |

Validation:

- \`size\` must be a safe integer in the inclusive range \`[2, 0x80000000]\`.
- A non-null \`bucketSize\` must be one of the supported bucket identifiers.
- Invalid values throw \`RangeError\`.

The configured \`size\` is stored as \`maxByteSize\`. It is an upper bound used by allocation methods; it is not the size of a preallocated heap. Allocation requests must be strictly smaller than this limit.

Example:

\`\`\`js
import Balloc from "balloc";

const memory = new Balloc();
const smallMemory = new Balloc(1024, "16u");
\`\`\`

## 2. Element types and capacity units

A bucket identifier uses the format \`[bit width][type suffix]\`.

| Category | Identifiers | JavaScript typed-array constructor |
|---|---|---|
| Unsigned integer | \`8u\`, \`16u\`, \`32u\`, \`64u\` | \`Uint8Array\`, \`Uint16Array\`, \`Uint32Array\`, \`BigUint64Array\` |
| Signed integer | \`8i\`, \`16i\`, \`32i\`, \`64i\` | \`Int8Array\`, \`Int16Array\`, \`Int32Array\`, \`BigInt64Array\` |
| Floating point | \`16f\`, \`32f\`, \`64f\` | \`Float16Array\`, \`Float32Array\`, \`Float64Array\` |

The selected typed-array constructor must exist in the JavaScript runtime. In particular, \`Float16Array\` requires runtime support for that constructor.

| Bucket width | Bytes per element |
|---:|---:|
| 8 bits | 1 |
| 16 bits | 2 |
| 32 bits | 4 |
| 64 bits | 8 |

The 64-bit integer types read and write JavaScript \`bigint\` values. The other listed types use JavaScript \`number\` values.

Capacity is expressed in **elements** by \`length()\` and in **bytes** by \`byteSize()\`. The \`alloc()\` size argument is in bytes, whereas the \`realloc()\` size argument is in elements.

## 3. Block lifecycle

### \`alloc(size = 16, bucketType = "32u")\`

Allocates a block with its own \`ArrayBuffer\` and returns a numeric handle.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`size\` | \`number\` | \`16\` | Buffer size in bytes. |
| \`bucketType\` | \`BucketType\` | \`"32u"\` | Element type for the block. Overridden by the constructor's non-null \`bucketSize\`. |

Validation and allocation rules:

- The effective bucket type must be supported.
- \`size\` must be a safe integer, at least 2, and strictly less than the instance's \`maxByteSize\`.
- \`size\` must be divisible by the element width in bytes. For example, a \`"32u"\` allocation must have a byte size divisible by 4.
- The typed-array capacity is \`size / bytesPerElement\`; no power-of-two rounding is performed.
- Invalid type or size throws \`RangeError\`.
- If the unsigned 32-bit handle space is exhausted, allocation throws \`RangeError\`.

The first successful allocation receives handle \`1\`. Handles increase monotonically. A handle is not reused after its block is freed. The handle is an identifier, not a byte offset or encoded header address.

Returns: \`number\`, the new handle.

Example:

\`\`\`js
const handler = memory.alloc(64, "16u");
// 32 elements, each 2 bytes
\`\`\`

### \`realloc(handler, newSize = null)\`

Replaces the block's buffer with a larger buffer and copies the occupied elements into it. The numeric handle and occupancy remain unchanged.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`handler\` | \`number\` | — | Handle of the block to resize. |
| \`newSize\` | \`number \| null\` | \`null\` | Requested new capacity in **elements**. If null, the current capacity is doubled. |

The requested capacity must be a safe integer greater than the current capacity when explicitly supplied. The effective capacity is capped at the largest element count whose byte size is strictly less than \`maxByteSize\`:

\`\`\`text
maxCapacity = floor((maxByteSize - 1) / bytesPerElement)
\`\`\`

If the capped capacity is not greater than the current capacity, \`RangeError\` is thrown. An invalid handle or a borrowed block causes \`Error\`. The method returns \`undefined\`.

Only occupied elements are copied. Values in unoccupied slots are not preserved.

### \`shrink(handler)\`

Reduces the block capacity to the smallest power of two that can contain its occupied elements, with a minimum capacity of two elements.

\`\`\`text
newCapacity = 2 ** ceil(log2(max(2, occupied)))
\`\`\`

The operation allocates a new buffer and copies the occupied elements. The handle and occupancy remain unchanged. Unoccupied slots are discarded.

If the calculated capacity is greater than or equal to the current capacity, the method returns without changing the block. An invalid handle or borrowed block causes \`Error\`. The method returns \`undefined\`.

### \`free(handler)\`

Removes the block associated with \`handler\` from the allocator registry. The handle becomes invalid and is never reused.

An invalid handle or borrowed block causes \`Error\`. The method returns \`undefined\`.

Freeing a block does not add its buffer to a recycling pool; blocks own independent buffers.

## 4. Capacity and occupancy queries

A block has two independent dimensions:

- **Capacity** is the number of elements physically available in its typed array.
- **Occupancy** is the number of elements currently considered part of its logical sequence.

The invariant maintained by the public operations is \`0 <= occupied <= capacity\`.

### \`length(handler)\`

Returns the physical capacity in elements.

- Return: \`number\`.
- Throws \`Error\` if the handle is invalid.
- Does not change the block.

### \`occupied(handler)\`

Returns the number of occupied elements.

- Return: \`number\`.
- Throws \`Error\` if the handle is invalid.
- Does not change the block.

### \`byteSize(handler)\`

Returns the physical buffer size in bytes. This is the full capacity, not the byte length of the occupied sequence.

- Return: \`number\`.
- Throws \`Error\` if the handle is invalid.
- Does not change the block.

### \`isFull(handler)\`

Returns whether occupancy is exactly equal to physical capacity.

- Return: \`boolean\`.
- Throws \`Error\` if the handle is invalid.
- Does not change the block.

## 5. Stack operations

Stack operations use the end of the occupied sequence.

### \`push(handler, value)\`

Writes \`value\` at index \`occupied\` and increments occupancy by one.

| Parameter | Type | Description |
|---|---|---|
| \`handler\` | \`number\` | Target block handle. |
| \`value\` | \`number \| bigint\` | Value converted by the block's typed array. |

- Returns \`true\` when the value is inserted.
- Returns \`false\` when the block is full; in that case, no write or occupancy change occurs.
- Throws \`Error\` for an invalid handle or borrowed block.

The value is subject to the conversion and range semantics of the selected typed-array element type.

### \`pop(handler)\`

Removes the last occupied element and returns its value. Occupancy is decremented before the element is read. The bytes in the vacated slot are not cleared.

- Return: \`number | bigint | undefined\`.
- Returns \`undefined\` when occupancy is zero; occupancy remains zero.
- Throws \`Error\` for an invalid handle or borrowed block.

### \`peek(handler)\`

Returns the element at index \`occupied - 1\` without changing occupancy.

- Return: \`number | bigint | undefined\`.
- Returns \`undefined\` for an empty block because the indexed read at \`-1\` produces \`undefined\`.
- Throws \`Error\` for an invalid handle or borrowed block.

## 6. Queue operations

Queue operations use the beginning of the occupied sequence.

### \`nudge(handler, value)\`

Inserts \`value\` at index zero. Existing occupied elements are shifted one position toward the end, and occupancy is incremented.

| Parameter | Type | Description |
|---|---|---|
| \`handler\` | \`number\` | Target block handle. |
| \`value\` | \`number \| bigint\` | Value written to the first slot. |

- Returns \`true\` when insertion succeeds.
- Returns \`false\` when the block is full; no elements are shifted in that case.
- Throws \`Error\` for an invalid handle or borrowed block.

The operation shifts the occupied range using the typed array's \`copyWithin()\` method. Its work is proportional to the number of elements shifted.

### \`pull(handler)\`

Returns the element at index zero, shifts the remaining occupied elements one position toward the beginning, and decrements occupancy.

- Return: \`number | bigint | undefined\`.
- Returns \`undefined\` without mutation when the block is empty.
- The vacated final slot is not cleared.
- Throws \`Error\` for an invalid handle or borrowed block.

### \`head(handler)\`

Returns the value stored in the first physical slot without changing occupancy.

- Return: \`number | bigint | undefined\`.
- Throws \`Error\` for an invalid handle.
- Unlike most read operations, \`head()\` does not reject a borrowed block.
- It does not check occupancy. On an empty block it reads the first physical slot, which is normally the typed array's initial zero value, rather than returning \`undefined\`.

## 7. Indexed access and search

All indexed access uses zero-based indices. The logical sequence is the occupied range \`[0, occupied)\`, not the entire physical capacity.

### \`get(handler, index)\`

Returns the element at \`index\` if the index is within the occupied range.

| Parameter | Type | Description |
|---|---|---|
| \`handler\` | \`number\` | Block handle. |
| \`index\` | \`number\` | Zero-based index. |

- Return: \`number | bigint | undefined\`.
- Returns \`undefined\` when \`index < 0\` or \`index >= occupied\`.
- Throws \`Error\` for an invalid handle.
- Does not reject a borrowed block.

### \`set(handler, index, value)\`

Replaces the element at an occupied index. Occupancy is not changed.

| Parameter | Type | Description |
|---|---|---|
| \`handler\` | \`number\` | Block handle. |
| \`index\` | \`number\` | Zero-based index in the occupied range. |
| \`value\` | \`number \| bigint\` | Replacement value. |

- Returns \`true\` when the index passes the occupied-range check and the assignment is performed.
- Returns \`false\` when \`index < 0\` or \`index >= occupied\`.
- Throws \`Error\` for an invalid handle or borrowed block.
- The assignment uses typed-array conversion semantics.

### \`has(handler, value)\`

Tests whether \`value\` occurs in the occupied range.

- Return: \`boolean\`.
- Searches only \`[0, occupied)\`.
- Uses \`TypedArray.prototype.includes()\` semantics (SameValueZero comparison).
- Throws \`Error\` for an invalid handle.
- Does not reject a borrowed block.

### \`indexOf(handler, searchElement, fromIndex = 0)\`

Returns the first index of \`searchElement\` in the occupied range, searching in ascending index order.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`handler\` | \`number\` | — | Block handle. |
| \`searchElement\` | \`number \| bigint\` | — | Value to find. |
| \`fromIndex\` | \`number\` | \`0\` | Starting index, interpreted according to typed-array \`indexOf()\` semantics. |

- Return: \`number\`; returns \`-1\` when no match exists.
- Searches only the occupied range.
- Uses strict equality semantics; for floating-point arrays, \`NaN\` does not match itself.
- Throws \`Error\` for an invalid handle.

### \`lastIndexOf(handler, searchElement, fromIndex = -1)\`

Returns the last index of \`searchElement\` in the occupied range, searching in descending index order.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`handler\` | \`number\` | — | Block handle. |
| \`searchElement\` | \`number \| bigint\` | — | Value to find. |
| \`fromIndex\` | \`number\` | \`-1\` | Starting index, interpreted according to typed-array \`lastIndexOf()\` semantics. |

- Return: \`number\`; returns \`-1\` when no match exists.
- The default \`-1\` starts at the last occupied element.
- Searches only the occupied range.
- Uses strict equality semantics.
- Throws \`Error\` for an invalid handle.

## 8. Bulk data operations

### \`clear(handler, value = 0)\`

Fills every physical slot with \`value\` and then sets occupancy to zero.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`handler\` | \`number\` | — | Block handle. |
| \`value\` | \`number \| bigint\` | \`0\` | Fill value. |

The operation affects both occupied and unoccupied slots. It does not change capacity.

- Return: \`undefined\`.
- Throws \`Error\` for an invalid handle or borrowed block.

### \`fill(handler, value, start = 0, end = undefined)\`

Fills the half-open range \`[start, end)\` with \`value\`. If \`end\` is \`undefined\`, it defaults to the physical capacity.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`handler\` | \`number\` | — | Block handle. |
| \`value\` | \`number \| bigint\` | — | Fill value. |
| \`start\` | \`number\` | \`0\` | Inclusive start index. |
| \`end\` | \`number \| undefined\` | capacity | Exclusive end index. |

Validation:

- \`start\` and the effective \`end\` must be safe integers.
- The range must satisfy \`0 <= start <= end <= capacity\`.
- An invalid range throws \`RangeError\`.
- An invalid handle or borrowed block throws \`Error\`.

After filling, occupancy becomes \`max(previousOccupancy, end)\`. Filling an empty range can therefore leave occupancy unchanged; filling a range that extends beyond the previous occupied end increases occupancy to \`end\`. Filling an earlier range does not reduce occupancy.

Return: \`undefined\`.

### \`fillAll(handler, value)\`

Fills every physical slot with \`value\` and sets occupancy to the full capacity.

- Return: \`undefined\`.
- Throws \`Error\` for an invalid handle or borrowed block.

Unlike \`clear()\`, the block is full after this operation.

### \`put(handler, data)\`

Copies values from an \`Array\` or a typed-array instance to the beginning of the block. The number of copied elements is limited to the destination capacity.

| Parameter | Type | Description |
|---|---|---|
| \`handler\` | \`number\` | Destination block handle. |
| \`data\` | \`Array \| TypedArray\` | Source sequence. \`DataView\` is not accepted as a typed array. |

For an ordinary array, the implementation copies a slice containing the values that fit. For a typed array, it passes a bounded \`subarray()\` to the destination typed array's \`set()\` method.

Occupancy becomes \`max(previousOccupancy, copiedElementCount)\`. Consequently, writing a shorter sequence does not reduce prior occupancy, and slots after the copied sequence are not cleared.

- Return: \`undefined\`.
- Throws \`TypeError\` if \`data\` is neither an ordinary array nor a typed array.
- Throws \`Error\` for an invalid handle or borrowed block.
- Native typed-array conversion errors, including incompatible Number/BigInt element conversions, propagate.

### \`pick(handler)\`

Returns a new typed array containing a copy of the occupied elements only.

- Return: a typed array with the same concrete constructor as the block.
- The returned array has independent storage; changing it does not change the block.
- An empty block produces an empty typed array of the block's element type.
- Throws \`Error\` for an invalid handle.
- Does not reject a borrowed block.

## 9. Scoped memory views

### \`withView(handler, callback)\`

### \`withView(handler1, handler2, ..., callback)\`

Runs a synchronous callback with zero-copy typed-array views over one or more blocks. The callback receives one view per handle, in the same order as the handles supplied.

Each view covers only the occupied elements, not the unused capacity. The view shares storage with its block: writes through the view immediately modify the block.

| Argument | Type | Description |
|---|---|---|
| \`handler...\` | \`number\` | One or more distinct block handles. |
| \`callback\` | \`Function\` | Final argument. Receives one typed-array view per handle. |

Return: exactly the value returned by the callback.

Validation and lifetime:

- At least one handle and a callback are required. Otherwise, \`TypeError\` is thrown.
- The final argument must be a function; otherwise, \`TypeError\` is thrown.
- Each handle must exist, must not be repeated, and must not already be borrowed. Violations throw \`Error\`.
- Blocks are marked borrowed before the callback is invoked.
- All successfully acquired borrow flags are released in a \`finally\` block, including when validation of a later handle fails or the callback throws.
- Exceptions thrown by the callback propagate unchanged.
- If the callback returns a Promise, the borrow is released as soon as the callback returns that Promise. The borrow is not extended until the Promise settles.

Do not retain, return, or use a borrowed view (or a subview derived from it) after the callback finishes.

While a block is borrowed, methods that mutate, resize, free, or exchange that block reject the operation with \`Error\`. This includes \`push()\`, \`pop()\`, \`peek()\`, \`nudge()\`, \`pull()\`, \`set()\`, \`clear()\`, \`fill()\`, \`fillAll()\`, \`put()\`, \`realloc()\`, \`shrink()\`, \`free()\`, and \`copyWithin()\`. \`copy()\` and \`append()\` reject a borrowed destination but permit a borrowed source. \`swap()\` rejects either borrowed block.

Read-only operations such as \`get()\`, \`has()\`, \`indexOf()\`, \`lastIndexOf()\`, \`length()\`, \`occupied()\`, \`byteSize()\`, \`isFull()\`, \`pick()\`, \`dump()\`, and \`head()\` do not all share the same borrow check; see each method's individual behavior. In particular, \`peek()\` rejects a borrowed block, whereas \`head()\` does not.

Example with one block:

\`\`\`js
const result = memory.withView(handler, view => {
    view[0] = 42;
    return view.length;
});
\`\`\`

Example with two blocks:

\`\`\`js
memory.withView(source, destination, (sourceView, destinationView) => {
    destinationView.set(sourceView.subarray(0, destinationView.length));
});
\`\`\`

## 10. Operations between blocks

### \`copy(source, destination, slots = 0xFFFFFFFF)\`

Copies occupied elements from the source block to the beginning of the destination block.

| Parameter | Type | Default | Description |
|---|---|---:|---|
| \`source\` | \`number\` | — | Source block handle. |
| \`destination\` | \`number\` | — | Destination block handle. |
| \`slots\` | \`number\` | \`0xFFFFFFFF\` | Maximum number of elements to copy. |

The copied count is:

\`\`\`text
min(source.occupied, destination.capacity, slots)
\`\`\`

The destination typed array's \`set()\` method performs element conversion. Destination occupancy becomes \`max(previousDestinationOccupancy, copiedCount)\`; it is not reduced if fewer elements are copied than were previously occupied.

- Return: the destination block's full typed-array view, not a copy.
- \`slots\` must be a non-negative safe integer; otherwise, \`RangeError\` is thrown.
- Invalid source or destination handles throw \`Error\`.
- A borrowed destination throws \`Error\`; a borrowed source is allowed.
- Source and destination may be the same handle.

### \`copyWithin(handler, target, start, length)\`

Copies a range within one block, supporting overlapping source and destination ranges.

| Parameter | Type | Description |
|---|---|---|
| \`handler\` | \`number\` | Block handle. |
| \`target\` | \`number\` | Destination start index. |
| \`start\` | \`number\` | Source start index. |
| \`length\` | \`number\` | Maximum number of elements to copy. |

Normalization and bounds:

1. All three numeric arguments must be finite; otherwise, \`RangeError\` is thrown.
2. Values are truncated toward zero.
3. Negative \`target\` and \`start\` values are interpreted relative to physical capacity.
4. \`target\` and \`start\` are clamped to the inclusive range from zero to capacity.
5. The effective copy length is clamped to zero or greater, the number of occupied source elements available after \`start\`, and the destination space available after \`target\`.

The operation updates occupancy to \`max(previousOccupancy, target + effectiveLength)\`. If the effective length is zero, it returns the block's typed-array view without changing occupancy.

- Return: the block's full typed-array view.
- Throws \`Error\` for an invalid handle or borrowed block.
- Throws \`RangeError\` if any argument is not finite.

This method operates on physical-capacity indices but never reads beyond the occupied source range.

### \`append(target, source)\`

Appends occupied source elements after the target's occupied sequence.

| Parameter | Type | Description |
|---|---|---|
| \`target\` | \`number\` | Destination block handle. |
| \`source\` | \`number\` | Source block handle. |

The appended count is the smaller of source occupancy and the free capacity remaining in the destination:

\`\`\`text
min(source.occupied, target.capacity - target.occupied)
\`\`\`

The destination occupancy increases by the appended count.

- Return: \`number\`, the number of elements actually appended.
- Returns \`0\` if no elements can be appended.
- Invalid handles throw \`Error\`.
- A borrowed destination throws \`Error\`; a borrowed source is allowed.
- The same handle may be supplied for both arguments. In this case, the occupied prefix is copied to the free region at the end of the same block.

### \`clone(handler)\`

Creates a new block with independent storage and copies the source block's entire typed-array contents, including unoccupied slots. The clone preserves the source occupancy and bucket type.

- Parameter: \`handler\`, source block handle (\`number\`).
- Return: \`number\`, the new block's handle.
- Invalid source handle throws \`Error\`.
- Allocation constraints still apply. If the source byte size is not a valid allocation size under this allocator's \`maxByteSize\`, or the handle space is exhausted, the allocation error propagates.

### \`swap(source, target)\`

Exchanges the block objects associated with two handles in the allocator registry. It does not copy element data and does not change the numeric handle values. After the operation, each handle refers to the block object previously associated with the other handle.

| Parameter | Type | Description |
|---|---|---|
| \`source\` | \`number\` | First block handle. |
| \`target\` | \`number\` | Second block handle. |

- Return: \`undefined\`.
- Invalid handles throw \`Error\`.
- If either block is borrowed, throws \`Error\`.
- Passing the same handle twice is a no-op.

## 11. Serialization

Balloc serializes blocks as CBOR version 2 envelopes. The encoded envelope contains the bucket identifier, physical capacity in elements, occupancy, and a typed-array payload containing only occupied elements.

### \`dump(handler)\`

Serializes a block.

- Parameter: \`handler\`, block handle (\`number\`).
- Return: \`Uint8Array\`, CBOR-encoded envelope.
- The payload is a copy of the occupied prefix; unused capacity is not serialized.
- Throws \`Error\` for an invalid handle or inconsistent capacity/occupancy metadata.
- Does not reject a borrowed block.

Envelope structure:

\`\`\`js
{
    v: 2,
    bucketType: "32u",
    capacity: 16,       // elements, not bytes
    occupied: 3,
    payload: Uint32Array([10, 20, 30])
}
\`\`\`

The object above illustrates the logical fields before CBOR encoding; \`dump()\` returns the encoded bytes, not this JavaScript object.

### \`load(serialized)\`

Decodes a CBOR envelope and allocates a new block from it.

| Parameter | Type | Description |
|---|---|---|
| \`serialized\` | \`ArrayBuffer \| Uint8Array\` | CBOR bytes produced from a compatible version 2 envelope. |

Validation is performed in this order:

1. The input must be an \`ArrayBuffer\` or \`Uint8Array\`; otherwise, \`TypeError\` is thrown.
2. The decoded value must be a non-null object and not an array; otherwise, \`TypeError\` is thrown.
3. The envelope version must equal \`2\`; otherwise, \`Error\` is thrown.
4. The bucket identifier must be supported; otherwise, \`TypeError\` is thrown.
5. If the allocator was constructed with a fixed \`bucketSize\`, the envelope bucket type must match it; otherwise, \`Error\` is thrown.
6. Capacity must be a safe integer in \`[2, 2 ** 31]\`; otherwise, \`RangeError\` is thrown.
7. Occupancy must be a safe integer in \`[0, capacity]\`; otherwise, \`RangeError\` is thrown.
8. Payload must be a typed array of the exact constructor corresponding to the bucket type, with length equal to occupancy; otherwise, \`TypeError\` is thrown.
9. Payload element width and byte length must match the selected bucket type; otherwise, \`TypeError\` is thrown.

After validation, capacity in elements is converted to bytes and passed to \`alloc()\`. The payload is copied into the new block and occupancy is restored.

- Return: \`number\`, handle of the newly allocated block.
- CBOR decoder errors propagate.
- Allocation errors (including \`RangeError\` when the capacity exceeds this allocator's configured limit) propagate.
- The serialized block's original handle is not restored; the new block receives a new handle.

Example:

\`\`\`js
const serialized = memory.dump(handler);
const restoredHandler = memory.load(serialized);
\`\`\`

## 12. Data-ingestion adapters

### \`loadData(adapter)\`

Delegates synchronous ingestion to an adapter object. Balloc calls \`adapter.load(this)\` and returns its result unchanged.

Adapter contract:

\`\`\`ts
interface FormatAdapter<Result = unknown> {
    load(allocator: Balloc): Result;
}
\`\`\`

| Parameter | Type | Description |
|---|---|---|
| \`adapter\` | \`FormatAdapter\` | Object with a callable \`load(allocator)\` method. |

- Return: exactly the value returned by \`adapter.load(this)\`; Balloc does not validate the result.
- Throws \`TypeError\` if the adapter is falsy or \`adapter.load\` is not a function.
- Exceptions thrown by the adapter propagate unchanged.
- The method is synchronous. If the adapter returns a Promise, that Promise is returned as-is and is not awaited.
- Balloc does not provide transaction or rollback behavior. The adapter is responsible for cleaning up blocks it allocated if ingestion fails.

Example:

\`\`\`js
const handler = memory.loadData({
    load(allocator) {
        const block = allocator.alloc(4, "8u");
        allocator.put(block, new Uint8Array([255, 0, 0, 255]));
        return block;
    }
});
\`\`\`

## 13. Error behavior and borrowing matrix

Unless a method documents a different exception, an unknown or freed handle causes \`Error\`.

| Method group | Invalid handle | Borrowed block |
|---|---|---|
| \`realloc()\`, \`shrink()\`, \`free()\` | \`Error\` | \`Error\` |
| \`push()\`, \`pop()\`, \`peek()\`, \`nudge()\`, \`pull()\` | \`Error\` | \`Error\` |
| \`set()\`, \`clear()\`, \`fill()\`, \`fillAll()\`, \`put()\`, \`copyWithin()\` | \`Error\` | \`Error\` |
| \`copy()\`, \`append()\` | \`Error\` for either handle | \`Error\` when destination is borrowed; borrowed source is permitted |
| \`swap()\` | \`Error\` for either handle | \`Error\` if either block is borrowed |
| \`get()\`, \`has()\`, \`indexOf()\`, \`lastIndexOf()\` | \`Error\` | Permitted |
| \`length()\`, \`occupied()\`, \`byteSize()\`, \`isFull()\`, \`pick()\`, \`dump()\`, \`head()\` | \`Error\` | Permitted |
| \`withView()\` | \`Error\` for invalid, duplicate, or already borrowed handles | Cannot borrow an already borrowed block |

Additional validation exceptions:

| Exception | Conditions |
|---|---|
| \`RangeError\` | Invalid constructor size or bucket type; invalid \`alloc()\` type/size; invalid \`realloc()\` capacity; invalid \`fill()\` range; invalid \`copy()\` slot count; non-finite \`copyWithin()\` arguments; invalid serialized capacity or occupancy; allocation limit exceeded. |
| \`TypeError\` | Invalid \`put()\` source; invalid \`withView()\` argument structure; invalid serialized input, envelope, bucket payload type, or payload length; invalid \`loadData()\` adapter. |
| \`Error\` | Invalid/freed handle; borrowed-block restrictions; unsupported serialization version; fixed bucket type mismatch. |

Native JavaScript errors caused by typed-array conversions or CBOR decoding are not wrapped by these methods unless explicitly stated.

## 14. Public API summary

| Method | Return type | Mutates block state |
|---|---|---|
| \`alloc(size?, bucketType?)\` | \`number\` | Creates a block |
| \`realloc(handler, newSize?)\` | \`void\` | Replaces storage; preserves occupied values |
| \`shrink(handler)\` | \`void\` | May replace storage and reduce capacity |
| \`free(handler)\` | \`void\` | Removes block |
| \`length(handler)\` | \`number\` | No |
| \`occupied(handler)\` | \`number\` | No |
| \`byteSize(handler)\` | \`number\` | No |
| \`isFull(handler)\` | \`boolean\` | No |
| \`push(handler, value)\` | \`boolean\` | Yes, when successful |
| \`pop(handler)\` | \`number \| bigint \| undefined\` | Yes, when non-empty |
| \`peek(handler)\` | \`number \| bigint \| undefined\` | No |
| \`nudge(handler, value)\` | \`boolean\` | Yes, when successful |
| \`pull(handler)\` | \`number \| bigint \| undefined\` | Yes, when non-empty |
| \`head(handler)\` | \`number \| bigint \| undefined\` | No |
| \`get(handler, index)\` | \`number \| bigint \| undefined\` | No |
| \`set(handler, index, value)\` | \`boolean\` | Yes, when index is occupied |
| \`has(handler, value)\` | \`boolean\` | No |
| \`indexOf(handler, searchElement, fromIndex?)\` | \`number\` | No |
| \`lastIndexOf(handler, searchElement, fromIndex?)\` | \`number\` | No |
| \`clear(handler, value?)\` | \`void\` | Yes |
| \`fill(handler, value, start?, end?)\` | \`void\` | Yes |
| \`fillAll(handler, value)\` | \`void\` | Yes |
| \`put(handler, data)\` | \`void\` | Yes |
| \`pick(handler)\` | \`TypedArray\` | No; returns a copy |
| \`withView(...handlers, callback)\` | Callback result | Callback can mutate borrowed storage |
| \`copy(source, destination, slots?)\` | \`TypedArray\` | Yes, destination |
| \`copyWithin(handler, target, start, length)\` | \`TypedArray\` | Yes |
| \`append(target, source)\` | \`number\` | Yes, target |
| \`clone(handler)\` | \`number\` | Creates an independent block |
| \`swap(source, target)\` | \`void\` | Exchanges block references |
| \`dump(handler)\` | \`Uint8Array\` | No; returns serialized copy |
| \`load(serialized)\` | \`number\` | Creates a restored block |
| \`loadData(adapter)\` | Adapter result | Depends on adapter |

## 15. Scope

This reference documents the consumer-facing constructor and methods implemented by Balloc 2.0.0. It intentionally excludes implementation-only fields and helpers. The allocator does not expose the former shared bump-allocation heap, generation-encoded handlers, region recycling, garbage collection, or diagnostic counters described by the pre-2.0 API.
