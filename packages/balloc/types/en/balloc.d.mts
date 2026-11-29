export type BucketType = '8u' | '16u' | '32u' | '64u' | '8i' | '16i' | '32i' | '64i' | '16f' | '32f' | '64f';
export type FormatAdapter = {
    /**
     * - Loads the data into the allocator
     * and returns the operation result. Balloc passes this value through without validating it.
     */
    load: (allocator: Balloc) => any;
};
/**
 * Contract for a synchronous data-ingestion adapter.
 *
 * The adapter receives the Balloc instance and uses its public API to
 * store the data, returning the handler identifying the main block.
 *
 * @typedef {Object} FormatAdapter
 * @property {(allocator: Balloc) => *} load - Loads the data into the allocator
 * and returns the operation result. Balloc passes this value through without validating it.
 */
/**
 * Memory block allocator with monotonic handles and typed views.
 *
 * Each allocation has its own ArrayBuffer; the instance keeps the blocks
 * in a handler-indexed registry and tracks each block's occupancy.
 */
export default class Balloc {
    maxByteSize: number;
    bucketSize: BucketType | null;
    bus: any;
    lastHandler: number;
    /**
     * Creates an allocator instance.
     *
     * Initializes the limit used to validate allocation requests,
     * the optional default bucket type, and the structures that associate
     * handles with blocks. Each block receives its own ArrayBuffer
     * when alloc() is called.
     *
     * @param {number|null} [size=0x80000000] Limit used to validate
     * the size requested by alloc(). Must be a safe integer
     * between 2 and 0x80000000.
     * @param {BucketType|null} [bucketSize=null] Default bucket type.
     * When set, it takes precedence over bucketType in alloc().
     * @throws {RangeError} If size or bucketSize is invalid.
     */
    constructor(size?: number | null, bucketSize?: BucketType | null);
    /**
     * Allocates a memory block and returns its handle.
     *
     * size specifies the ArrayBuffer size in bytes. The typed view is
     * selected by bucketType and contains the number of elements
     * that fit this buffer size. If the instance has
     * bucketSize set, it takes precedence over bucketType.
     *
     * Each allocation receives a monotonic handle that is never reused. The identifier
     * space is limited to 32 unsigned bits.
     *
     * @param {number} [size=16] ArrayBuffer size in bytes. Must be
     * a safe integer greater than or equal to 2 and less than maxByteSize.
     * @param {BucketType} [bucketType="32u"] Typed view type.
     * @returns {number} Handle of the allocated block.
     * @throws {RangeError} If the bucket type or size is invalid.
     */
    alloc(size?: number, bucketType?: BucketType): number;
    /**
     * Replaces a block's storage with a buffer of greater capacity.
     *
     * newSize is expressed in elements. If omitted or null, the capacity
     * doubles; the result is capped by maxByteSize converted to
     * elements according to BYTES_PER_ELEMENT. The occupied elements are
     * copied to the new buffer.
     *
     * @param {number} handler Block handle.
     * @param {number|null} [newSize=null] New capacity in elements.
     * @returns {void}
     * @throws {Error} If the handle does not exist or the block is borrowed.
     * @throws {RangeError} If the new capacity is not a safe integer
     * greater than the current capacity.
     */
    realloc(handler: number, newSize?: number | null): void;
    /**
     * Reduces the block capacity to an amount calculated from
     * its occupancy.
     *
     * The new capacity is the smallest power of two that can hold the occupied
     * elements, with a minimum of two elements. The method creates a new ArrayBuffer
     * and copies the occupied elements. If the calculated capacity is not smaller
     * than the current capacity, a RangeError is thrown. No region recycling or
     * heap compaction is performed.
     *
     * @param {number} handler Block handle.
     * @returns {void}
     * @throws {Error} If the handle does not exist or the block is borrowed.
     * @throws {RangeError} If the calculated capacity is not smaller than the current capacity.
     */
    shrink(handler: number): void;
    /**
         * Frees a block and permanently invalidates its handle.
         *
         * Removes the entry from bus. Handles are not reused. There is no
         * coalescing or recycling of regions in a shared heap.
         *
         * @param {number} handler Handle of the block to free.
         * @returns {void}
         * @throws {Error} If the handle does not exist or the block is borrowed.
         */
    free(handler: number): void;
    /**
     * Adds an element to the end of the block's occupied sequence.
     *
     * The element is written to the first free position after the last occupied
     * element. The block's occupancy is incremented only when space is available
     * within its capacity.
     *
     * @param {number} handler - Block handle.
     * @param {number} value - Value to insert.
     * @returns {boolean} `true` if the value was inserted; `false` if the block
     * has no available space.
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     *
     */
    push(handler: number, value: number): boolean;
    /**
     * Removes and returns the last occupied element. If the block is empty,
     * returns undefined without changing its occupancy.
     *
     * @param {number} handler Block handle.
     * @returns {number|bigint|undefined} Value at the index immediately before
     * the occupancy is decremented.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    pop(handler: number): number | bigint | undefined;
    /**
     * Returns the last occupied element without removing it.
     *
     * @param {number} handler - Block handle.
     * @returns {number|undefined} Last occupied value, or `undefined` if the
     * block is empty.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    peek(handler: number): number | undefined;
    /**
     * Shifts the occupied elements one position toward the end of the block.
     *
     * Runs copyWithin(1, 0, occupied) on the typed view. The
     * value argument is not used, occupancy is not changed, and the method returns
     * the typed view itself.
     *
     * @param {number} handler Block handle.
     * @param {number} value Currently unused parameter.
     * @returns {TypedArray} Typed view of the block.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    nudge(handler: number, value: number): TypedArray;
    /**
     * Returns the value in the first slot and shifts the remaining occupied
     * elements one position toward the beginning of the block.
     *
     * The implementation does not decrement occupancy after shifting.
     *
     * @param {number} handler Block handle.
     * @returns {number|bigint|undefined} Value stored in the first slot.
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    pull(handler: number): number | bigint | undefined;
    /**
     * Returns the value stored in the block's first slot.
     *
     * Reading does not change occupancy. The method does not check the borrowed flag.
     *
     * @param {number} handler Block handle.
     * @returns {number|bigint|undefined} Value in the first slot.
     * @throws {Error} If the handle does not exist.
     */
    head(handler: number): number | bigint | undefined;
    /**
     * Checks whether a value is present among the block's occupied elements.
     *
     * The search is performed directly on the auxiliary `TypedArray` and considers
     * only the currently occupied range, not the entire physical capacity
     * reserved.
     *
     * @param {number} handler - Block handle.
     * @param {number} value - Value to search for.
     * @returns {boolean} `true` if `value` is present among the
     * occupied elements; otherwise, `false`.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    has(handler: number, value: number): boolean;
    /**
     * Finds the first occurrence of an element in the block's occupied sequence.
     *
     *
     * @param {number} handler - Block handle.
     * @param {number|bigint} searchElement - Element to find.
     * @param {number} [fromIndex=0] - Index from which the search starts.
     * @returns {number} Index of the first occurrence, or `-1` if the
     * element is not found or the block is empty.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    indexOf(handler: number, searchElement: number | bigint, fromIndex?: number): number;
    /**
     * Finds the last occurrence of an element in the block's occupied sequence.
     *
     * By default, the search starts at the last occupied element.
     *
     * @param {number} handler - Block handle.
     * @param {number|bigint} searchElement - Element to find.
     * @param {number} [fromIndex=-1] - Index from which the search starts.
     * @returns {number} Index of the last occurrence, or `-1` if the
     * element is not found or the block is empty.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    lastIndexOf(handler: number, searchElement: number | bigint, fromIndex?: number): number;
    /**
    * Returns the occupied element at a zero-based index.
    *
    * Indices outside the `[0, occupied)` range are not considered errors and
    * result in `undefined`.
    *
    * @param {number} handler - Block handle.
    * @param {number} index - Zero-based index of the element.
    * @returns {number|undefined} Value stored at the index, or `undefined` if
    * the index is outside the occupied region.
    * @throws {Error} If the handle is invalid or corrupted.
    */
    get(handler: number, index: number): number | undefined;
    /**
     * Replaces the value stored at an occupied index.
     *
     * The operation does not change block occupancy. Indices outside the
     * `[0, occupied)` range are ignored and result in `false`.
     *
     * @param {number} handler - Block handle.
     * @param {number} index - Zero-based index of the element.
     * @param {number} value - New value.
     * @returns {boolean} `true` if the value was written; `false` if the index
     * is outside the occupied region.
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    set(handler: number, index: number, value: number): boolean;
    /**
     * Resets the block's occupancy and fills its entire physical capacity with
     * the same value.
     *
     * Filling covers all available slots, not just the
     * currently occupied elements. After the operation, the block is considered
     * empty regardless of the value used to fill it.
     *
     * @param {number} handler - Block handle.
     * @param {number} [value=0] - Value used to fill all slots.
     * @returns {void}
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    clear(handler: number, value?: number): void;
    /**
     * Fills the typed view using the supplied bounds.
     *
     * The operation delegates filling to TypedArray.prototype.fill().
     * Because end defaults to null and is passed explicitly, it is
     * converted to zero by the native API; therefore, the default call
     * normally fills no elements. Regardless of the range,
     * the implementation sets occupancy to the view's total length.
     *
     * @param {number} handler Block handle.
     * @param {number|bigint} value Value used to fill the view.
     * @param {number} [start=0] Starting index.
     * @param {number} [end=pack.dataBus.length] Exclusive end index.
     * @returns {void}
     * @throws {Error} If the handle does not exist or the block is borrowed.
     */
    fill(handler: number, value: number | bigint, start?: number, end?: number): void;
    /**
     * Fills all physical slots in the block with a value and marks the entire
     * capacity as occupied.
     *
     * Unlike `clear()`, this operation results in a fully
     * occupied block.
     *
     * @param {number} handler - Block handle.
     * @param {number} value - Value used to fill the block.
     * @returns {void}
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    fillAll(handler: number, value: number): void;
    /**
     * Copies elements from an `Array` or `TypedArray` to the beginning of the block.
     *
     * The copied amount is limited by the block's capacity. Occupancy is
     * updated to the greater of the previous occupancy and the amount
     * actually copied; therefore, a call to `put()` does not reduce
     * existing occupancy when given a shorter sequence.
     *
     * For an `Array`, only the first elements that fit are copied.
     * For a `TypedArray`, a subarray of the source is used without an
     * intermediate copy.
     *
     * @param {number} handler - Block handle.
     * @param {Array|TypedArray} data - Sequence of values to copy.
     * @returns {void}
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     * @throws {TypeError} If `data` is neither an `Array` nor a `TypedArray`.
     */
    put(handler: number, data: any[] | TypedArray): void;
    /**
    * Returns a copy of the elements currently occupied by the block.
    *
    * The result is a `TypedArray` of the same type configured by
    * `bucketSize`. Unoccupied physical capacity is not included in the result.
    *
    * The operation does not expose the internal storage directly:
    * `TypedArray.prototype.slice()` produces a copy with independent
    * storage.
    *
    * @param {number} handler - Block handle.
    * @returns {TypedArray} Copy of the elements occupied by the block. When
    * the block is empty, returns an empty `TypedArray` of the configured type.
    * @throws {Error} If the handle is invalid or corrupted.
    */
    pick(handler: number): TypedArray;
    /**
         * Executes a synchronous callback with direct subviews of one or more blocks.
         *
         * The arguments contain one or more handles, followed by a function.
         * Each view covers only the occupied elements and shares the block's
         * storage. The blocks are marked as borrowed during
         * execution and released in finally, even if the callback throws
         * an exception. Duplicate handles are not allowed.
         *
         * The views must not be retained or used after the callback returns.
         *
         * @param {...(number|Function)} args Handles followed by the callback.
         * @returns {*} Value returned by the callback.
         * @throws {TypeError} If a handle or callback is missing, or if the last
         * argument is not a function.
         * @throws {Error} If any handle does not exist, is duplicated,
         * or is already borrowed.
         */
    withView(...args: (number | Function)[]): any;
    /**
     * Returns the block's physical capacity in bytes.
     *
     * Capacity is the space reserved for all slots in the
     * block, regardless of how many elements are currently
     * occupied.
     *
     * @param {number} handler - Block handle.
     * @returns {number} Physical capacity of the block, in bytes.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    byteSize(handler: number): number;
    /**
     * Returns the number of elements currently occupied in the block.
     *
     * @param {number} handler - Block handle.
     * @returns {number} Number of occupied elements.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    occupied(handler: number): number;
    /**
     * Returns the block capacity as a number of elements.
     *
     * The value corresponds to the total number of physically reserved slots,
     * not the number currently occupied.
     *
     * @param {number} handler - Block handle.
     * @returns {number} Total number of slots available in the block.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    length(handler: number): number;
    /**
     * Checks whether the memory block has reached its allocation capacity.
     *
     * A block is considered full when the number of occupied elements
     * equals its total allocated capacity, leaving no available positions
     * to store new elements.
     *
     * @param {number} handler - Block handle.
     * @returns {boolean} `true` if the block is full; otherwise, `false`.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    isFull(handler: number): boolean;
    /**
     * Copies occupied elements from one block to the beginning of another.
     *
     * The copied amount is the minimum of the source occupancy, destination
     * capacity, and slots. The copy uses TypedArray.prototype.set(), converting
     * values according to the destination view type. Destination occupancy
     * becomes the greater of the previous occupancy and the number of
     * copied elements.
     *
     * @param {number} source Handle of the source block.
     * @param {number} destination Handle of the destination block.
     * @param {number} [slots=UNKNOWN] Maximum number of elements to copy.
     * @returns {TypedArray} Typed view of the destination block.
     * @throws {Error} If either handle does not exist or the destination is borrowed.
     */
    copy(source: number, destination: number, slots?: number): TypedArray;
    /**
     * Copies a region of elements within the same block.
     *
     * Indices are zero-based and follow the semantics of
     * `Array.prototype.copyWithin()`: `target` identifies the destination position,
     * `start` the source starting position, and `length` the maximum number of
     * elements to copy.
     *
     * Negative indices are interpreted relative to the end of the block's
     * capacity. After normalization, the indices are clamped to the physical
     * capacity. The copied amount is also limited by the elements
     * actually occupied and by the space available from `target`.
     *
     * The operation supports overlapping regions and can increase the block's
     * occupancy when the destination range extends beyond the current occupancy.
     *
     * @param {number} handler - Block handle.
     * @param {number} target - Starting destination index.
     * @param {number} start - Starting source index.
     * @param {number} length - Maximum number of elements to copy.
     * @returns {Uint8Array} The `dataBus` after the operation.
     * @throws {Error} If the handle is invalid or corrupted, or the block is borrowed by withView().
     */
    copyWithin(handler: number, target: number, start: number, length: number): Uint8Array;
    /**
     * Appends the occupied elements of `source` to the end of `target`.
     *
     * The copied amount is limited by the number of occupied elements in the
     * source and by the remaining free space in the destination capacity.
     *
     * The operation supports `target` and `source` referring to the same block.
     * In this case, the copy is performed within the block itself and
     * preserves the overlapping-region semantics of `copyWithin()`.
     *
     * @param {number} target - Handle of the block that will receive the elements.
     * @param {number} source - Handle of the block whose elements will be
     * appended.
     * @returns {number} Number of elements actually appended.
     * @throws {Error} If the handles are invalid or corrupted
     * or the destination block is borrowed by withView().
     */
    append(target: number, source: number): number;
    /**
     * Creates an independent copy of a block.
     *
     * The original view size is passed to alloc() as a size in bytes.
     * For types with more than one byte per element, the resulting capacity
     * may be smaller than the original; in that case, set() may throw a RangeError
     * when attempting to copy the entire view. The view's elements are copied,
     * including those outside the occupied region.
     *
     * The new block receives its own handle.
     *
     * @param {number} handler - Handle of the block to clone.
     * @returns {number} Handle of the new block.
     * @throws {Error} If the handle is invalid or corrupted.
     */
    clone(handler: number): number;
    /**
     * Swaps the block objects associated with two handles.
     *
     * The operation swaps the references stored in bus; it does not copy data
     * or change the numeric handles. After the swap, each handle points
     * to the block object previously associated with the other handle.
     *
     * @param {number} source First handle.
     * @param {number} target Second handle.
     * @returns {void}
     * @throws {Error} If either handle does not exist or either block is
     * borrowed.
     */
    swap(source: number, target: number): void;
    /**
     * Serializes a block into a CBOR version 2 envelope.
     *
     * The envelope contains the bucket type, capacity in elements,
     * occupancy, and a copy of the occupied elements (payload). Encoding
     * is performed by cbor-x's encode().
     *
     * @param {number} handler Block handle.
     * @returns {Uint8Array} Serialized CBOR data.
     * @throws {Error} If the handle does not exist or the capacity
     * or occupancy metadata is inconsistent.
     */
    dump(handler: number): Uint8Array;
    /**
     * Decodes a CBOR envelope and recreates the serialized block.
     *
     * Accepts only ArrayBuffer or Uint8Array. Validates the envelope structure,
     * version 2, bucket type, capacity, occupancy, and the type and
     * length of the payload. If the instance has bucketSize fixed in the
     * constructor, the serialized type must match it. The capacity
     * recorded in elements is converted to bytes before allocation.
     *
     * @param {Uint8Array|ArrayBuffer} serialized Buffer containing the CBOR envelope.
     * @returns {number} Handle of the restored block.
     * @throws {TypeError} If the input, envelope, or payload have
     * invalid types or structures.
     * @throws {Error} If the version is not 2 or the bucket type differs
     * from bucketSize when the instance has a fixed default type.
     * @throws {RangeError} If the capacity or occupancy is invalid.
     */
    load(serialized: Uint8Array | ArrayBuffer): number;
    /**
     * Loads data by delegating the operation to an adapter.
     *
     * The adapter must expose a load(allocator) function. It is called
     * synchronously with the current Balloc instance, and its return value
     * is passed through unchanged.
     *
     * @param {FormatAdapter} adapter Adapter implementing load(allocator).
     * @returns {*} Value returned by adapter.load(this).
     * @throws {TypeError} If the adapter does not exist or load is not a function.
     */
    loadData(adapter: FormatAdapter): any;
}
