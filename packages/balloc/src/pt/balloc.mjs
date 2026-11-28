import { encode, decode } from 'cbor-x';

/**
 * Flag indicando valor inválido ou desconhecido.
 */
const UNKNOWN = 0xFFFFFFFF >>> 0;

/**
 * Mapeia identificadores de bucket para o construtor de TypedArray e
 * a largura do elemento em bits.
 *
 * Inteiros aceitam larguras de 8, 16, 32 e 64 bits; ponto flutuante
 * aceita 16, 32 e 64 bits. Os sufixos são u (inteiro não sinalizado),
 * i (inteiro sinalizado) e f (ponto flutuante).
 *
 * O identificador segue o formato [largura][tipo], por exemplo, 32u,
 * 64i ou 32f.
 */
const BUCKET_MAPPING = Object.freeze({
    "8u": { type: "Uint8", bits: 8 },
    "16u": { type: "Uint16", bits: 16 },
    "32u": { type: "Uint32", bits: 32 },
    "64u": { type: "BigUint64", bits: 64 },
    "8i": { type: "Int8", bits: 8 },
    "16i": { type: "Int16", bits: 16 },
    "32i": { type: "Int32", bits: 32 },
    "64i": { type: "BigInt64", bits: 64 },
    "16f": { type: "Float16", bits: 16 },
    "32f": { type: "Float32", bits: 32 },
    "64f": { type: "Float64", bits: 64 }
});

/**
 * Tipos de bucket suportados pelo alocador:
 * - Inteiros não sinalizados: '8u', '16u', '32u', '64u'
 * - Inteiros sinalizados: '8i', '16i', '32i', '64i'
 * - Ponto flutuante: '16f', '32f', '64f'
 *
 * @typedef {'8u'|'16u'|'32u'|'64u'|'8i'|'16i'|'32i'|'64i'|'16f'|'32f'|'64f'} BucketType
 */

/**
 * Constante legada de detecção de endianness.
 *
 * Não é utilizada pela implementação atual, que mantém cada bloco em
 * uma TypedArray própria.
 *
 * @deprecated
 */
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;


/**
 * Layout legado de header de metadados.
 *
 * A implementação atual não cria headers nem utiliza este formato;
 * cada bloco mantém seus metadados no objeto armazenado em bus.
 *
 * @deprecated
 */
const HEADER_SIZE = 16 >>> 0;
const ADDRESS_OFFSET = 0 >>> 0;
const OCCUPIED_OFFSET = 4 >>> 0;
const CAPACITY_OFFSET = 8 >>> 0;
const COOKIE_OFFSET = 9 >>> 0;
const FLAGS_OFFSET = 10 >>> 0;

/**
 * Flag legada de empréstimo de view.
 *
 * O estado atual é mantido na propriedade borrowed de cada bloco,
 * não em um campo de flags de header.
 *
 * @deprecated
 */
const VIEW_LOCK = 1 >>> 0;


const ROTATE_32BITS = 4294967296;
const CLAMP_11BITS = 0x7FF >>> 0;

/**
 * Tipo legado para os metadados do modelo anterior de handles e headers.
 *
 * Não representa a estrutura dos blocos na implementação atual.
 *
 * @typedef {Object} Metadata
 * @property {number} byteCapacity Capacidade legada em bytes.
 * @property {number} capacityExponent Expoente legado da capacidade.
 * @property {number} dataAddress Endereço legado no dataBus.
 * @property {number} generation Geração legada do handler.
 * @property {number} headerAddress Endereço legado do header.
 * @property {number} occupied Quantidade de elementos ocupados.
 * @property {number} borrowed Estado legado de empréstimo.
 * @deprecated
 */

/**
 * Verifica se um valor é uma instância de TypedArray.
 * 
 * @param {any} val - Valor a ser testado.
 * @returns {boolean} `true` se o valor for um TypedArray, caso contrário `false`.
 */
const isTypedArray = (val) => ArrayBuffer.isView(val) && !(val instanceof DataView);

/**
 * Contrato de um adaptador síncrono para ingestão de dados.
 *
 * O adaptador recebe a instância do Balloc e utiliza sua API pública para
 * armazenar os dados, retornando o handler que identifica o bloco principal.
 *
 * @typedef {Object} FormatAdapter
 * @property {(allocator: Balloc) => *} load - Carrega os dados no alocador
 * e retorna o resultado da operação. O Balloc repassa esse valor sem validá-lo.
 */

/**
 * Alocador de blocos de memória com handlers monotônicos e views tipadas.
 *
 * Cada alocação possui um ArrayBuffer próprio; a instância mantém os blocos
 * em um registro indexado por handler e acompanha a ocupação de cada bloco.
 */
export default class Balloc {

    /**
     * Cria uma instância do alocador.
     *
     * Inicializa o limite usado para validar solicitações de alocação,
     * o tipo de bucket padrão opcional e as estruturas que associam
     * handlers aos blocos. Cada bloco recebe seu próprio ArrayBuffer
     * quando alloc() é chamado.
     *
     * @param {number|null} [size=0x80000000] Limite usado na validação
     * do tamanho solicitado por alloc(). Deve ser um inteiro seguro
     * entre 2 e 0x80000000.
     * @param {BucketType|null} [bucketSize=null] Tipo de bucket padrão.
     * Quando definido, prevalece sobre bucketType em alloc().
     * @throws {RangeError} Se size ou bucketSize forem inválidos.
     */
    constructor(size = null, bucketSize = null) {
        size = size ?? 0x80000000;
        if (!Number.isSafeInteger(size) || size < 2 || size > 0x80000000) throw new RangeError(`Parameter size must be in range [2, 0x80000000] but size is ${size}`);

        if (bucketSize !== null && !BUCKET_MAPPING[bucketSize]) {
            throw new RangeError(`bucketSize must be in ([ 8 || 16 || 32 || 64][ u || i ]) || ([ 16 || 32 || 64][ f ]) but I found ${bucketSize}`);
        }

        this.maxByteSize = size;
        this.bucketSize = bucketSize;
        this.bus = Object.create(null);
        this.lastHandler = 0;
    }


    /**
     * Aloca um bloco de memória e retorna seu handler.
     *
     * size define o tamanho do ArrayBuffer em bytes. A view tipada é
     * selecionada por bucketType e contém a quantidade de elementos
     * compatível com esse tamanho de buffer. Se a instância tiver
     * bucketSize definido, ele prevalece sobre bucketType.
     *
     * Cada alocação recebe um handler monotônico, nunca reutilizado. O espaço
     * de identificadores é limitado a 32 bits sem sinal.
     *
     * @param {number} [size=16] Tamanho do ArrayBuffer em bytes. Deve ser
     * inteiro seguro, maior ou igual a 2 e menor que maxByteSize.
     * @param {BucketType} [bucketType="32u"] Tipo da view tipada.
     * @returns {number} Handler do bloco alocado.
     * @throws {RangeError} Se o tipo de bucket ou o tamanho forem inválidos.
     */
    alloc(size = 16, bucketType = "32u") {
        bucketType = this.bucketSize ?? bucketType;
        if (!BUCKET_MAPPING[bucketType]) {
            throw new RangeError(`bucketSize must be in ([ 8 || 16 || 32 || 64][ u || i ]) || ([ 16 || 32 || 64][ f ]) but I found ${bucketType}`);
        }
        if (!Number.isSafeInteger(size) || size < 2 || size >= this.maxByteSize || size % (BUCKET_MAPPING[bucketType].bits / 8) !== 0) throw new RangeError(`Parameter size must be an aligned integer in range [2, ${this.maxByteSize}) for ${bucketType}`);

        if (this.lastHandler >= 0xFFFFFFFF) throw new RangeError("Handler space exhausted");
        const newHandler = ++this.lastHandler;
        const newPack = this.bus[newHandler] = Object.create(null);

        newPack.bucketType = bucketType;
        newPack.dataBuffer = new ArrayBuffer(size);
        newPack.dataBus = new globalThis[`${BUCKET_MAPPING[newPack.bucketType].type}Array`](newPack.dataBuffer);
        newPack.occupied = 0;
        newPack.borrowed = 0;

        return newHandler;
    }

    /**
     * Substitui o armazenamento de um bloco por um buffer de maior capacidade.
     *
     * newSize é expresso em elementos. Se omitido ou null, a capacidade
     * dobra; o resultado é limitado por maxByteSize. Os elementos ocupados
     * são copiados e as referências internas ao buffer e à view são
     * atualizadas.
     *
     * @param {number} handler Handler do bloco.
     * @param {number|null} [newSize=null] Nova capacidade em elementos.
     * @returns {void}
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     * @throws {RangeError} Se a nova capacidade não for um inteiro seguro
     * maior que a capacidade atual.
     */
    realloc(handler, newSize = null) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        const oldCapacity = pack.dataBus.length;
        const maxCapacity = Math.floor((this.maxByteSize - 1) / pack.dataBus.BYTES_PER_ELEMENT);
        const newCapacity = Math.min(newSize ?? oldCapacity * 2, maxCapacity);

        if (!Number.isSafeInteger(newCapacity) || newCapacity <= oldCapacity) {
            throw new RangeError("Invalid reallocation size");
        }

        const newBuffer = new ArrayBuffer(newCapacity * pack.dataBus.BYTES_PER_ELEMENT);
        const newDataBus = new globalThis[`${BUCKET_MAPPING[pack.bucketType].type}Array`](newBuffer);

        newDataBus.set(pack.dataBus.subarray(0, pack.occupied));

        pack.dataBuffer = newBuffer;
        pack.dataBus = newDataBus;
        pack.dataAdapter = new DataView(newBuffer);
        pack.writer = pack.dataAdapter[`set${pack.bucketType}`].bind(pack.dataAdapter);
        pack.reader = pack.dataAdapter[`get${pack.bucketType}`].bind(pack.dataAdapter);
    }

    /**
     * Reduz a capacidade do bloco para uma quantidade calculada a partir
     * de sua ocupação.
     *
     * O valor calculado é max(2, 32 - clz32(max(2, occupied) - 1)) e é usado
     * diretamente como quantidade de elementos, não como expoente de uma
     * potência de dois. O método cria um novo ArrayBuffer e tenta copiar
     * todos os elementos ocupados; se essa quantidade exceder o novo
     * comprimento, TypedArray.set() lança RangeError. Não há reciclagem
     * de regiões nem compactação de heap.
     *
     * @param {number} handler Handler do bloco.
     * @returns {void}
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     * @throws {RangeError} Se a capacidade calculada não for menor que a atual.
     */
    shrink(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        const oldCapacity = pack.dataBus.length;
        const newCapacity = 2 ** Math.ceil(Math.log2(Math.max(2, pack.occupied)));

        if (!Number.isSafeInteger(newCapacity) || newCapacity >= oldCapacity) {
            throw new RangeError("Invalid reallocation size");
        }

        const newBuffer = new ArrayBuffer(newCapacity * pack.dataBus.BYTES_PER_ELEMENT);
        const newDataBus = new globalThis[`${BUCKET_MAPPING[pack.bucketType].type}Array`](newBuffer);

        newDataBus.set(pack.dataBus.subarray(0, pack.occupied));

        pack.dataBuffer = newBuffer;
        pack.dataBus = newDataBus;
        pack.dataAdapter = new DataView(newBuffer);
        pack.writer = pack.dataAdapter[`set${pack.bucketType}`].bind(pack.dataAdapter);
        pack.reader = pack.dataAdapter[`get${pack.bucketType}`].bind(pack.dataAdapter);
    }

/**
     * Libera um bloco e invalida permanentemente seu handler.
     *
     * Remove a entrada de bus. Handlers não são reutilizados. Não há
     * coalescência ou reciclagem de regiões de um heap compartilhado.
     *
     * @param {number} handler Handler do bloco a liberar.
     * @returns {void}
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     */
    free(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        delete this.bus[handler];
    }
    // ========== RECICLAGEM ==========

    /**
     * Método obsoleto sem implementação.
     *
     * Permanece na classe por compatibilidade com a API anterior. Não registra
     * regiões livres nem altera o estado do alocador.
     *
     * @param {number} capacity Parâmetro legado, sem efeito.
     * @param {number} address Parâmetro legado, sem efeito.
     * @returns {undefined}
     * @deprecated
     */
    recyclePush(capacity, address) {
    }

    /**
     * Método obsoleto sem implementação.
     *
     * Não consulta nem remove regiões de uma lista de reciclagem.
     *
     * @param {number} capacity Parâmetro legado, sem efeito.
     * @returns {undefined}
     * @deprecated
     */
    recyclePop(capacity) {
    }

    // ========== COLETA DE LIXO ==========

    /**
     * Método obsoleto sem implementação.
     *
     * Não compacta memória nem altera os blocos alocados nesta versão.
     *
     * @returns {undefined}
     * @deprecated
     */
    gc() {
    }

    // ========== ESCALONAGEM ==========

    /**
     * Método interno obsoleto sem implementação.
     *
     * Não expande buffers nem modifica o armazenamento dos blocos.
     *
     * @returns {undefined}
     * @private
     * @deprecated
     */
    grow() {
    }

    /**
     * Método interno obsoleto sem implementação.
     *
     * Não expande estruturas de metadados nesta versão.
     *
     * @returns {undefined}
     * @private
     * @deprecated
     */
    headerGrow() {
    }

    // ========== OPERAÇÕES DE STACK ==========

    /**
     * Adiciona um elemento ao final da sequência ocupada pelo bloco.
     *
     * O elemento é gravado na primeira posição livre após o último elemento
     * ocupado. A ocupação do bloco é incrementada somente quando existe espaço
     * disponível em sua capacidade.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} value - Valor a ser inserido.
     * @returns {boolean} `true` se o valor foi inserido; `false` se o bloco
     * já estiver sem espaço disponível.
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     * 
     */
    push(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        if (pack.occupied >= pack.dataBus.length) return false;
        pack.dataBus[pack.occupied++] = value;
        return true;
    }

    /**
     * Remove e retorna o último elemento ocupado. Se o bloco estiver vazio,
     * retorna undefined sem alterar a ocupação.
     *
     * @param {number} handler Handler do bloco.
     * @returns {number|bigint|undefined} Valor encontrado no índice anterior
     * à redução da ocupação.
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     */
    pop(handler) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        if (pack.occupied === 0) return undefined;
        return pack.dataBus[--pack.occupied];
    }

    /**
     * Retorna o último elemento ocupado sem removê-lo.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number|undefined} Último valor ocupado ou `undefined` se o
     * bloco estiver vazio.
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     */
    peek(handler) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        return pack.dataBus[pack.occupied - 1];
    }

    // ========== OPERAÇÕES DE QUEUE ==========

    /**
     * Desloca os elementos ocupados uma posição em direção ao fim do bloco.
     *
     * Executa copyWithin(1, 0, occupied) sobre a view tipada. O argumento
     * value não é utilizado, a ocupação não é alterada e o método retorna
     * a própria view tipada.
     *
     * @param {number} handler Handler do bloco.
     * @param {number} value Parâmetro atualmente não utilizado.
     * @returns {TypedArray} View tipada do bloco.
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     */
    nudge(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        return pack.dataBus.copyWithin(1, 0, pack.occupied);
    }

    /**
     * Retorna o valor do primeiro slot e desloca os elementos ocupados
     * restantes uma posição em direção ao início do bloco.
     *
     * A implementação não decrementa a ocupação após o deslocamento.
     *
     * @param {number} handler Handler do bloco.
     * @returns {number|bigint|undefined} Valor armazenado no primeiro slot.
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     */
    pull(handler) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        const result = pack.dataBus[0];
        pack.dataBus.copyWithin(0, 1, pack.occupied);

        return result;
    }

    /**
     * Retorna o valor armazenado no primeiro slot do bloco.
     *
     * A leitura não altera a ocupação. O método não verifica a flag borrowed.
     *
     * @param {number} handler Handler do bloco.
     * @returns {number|bigint|undefined} Valor do primeiro slot.
     * @throws {Error} Se o handler não existir.
     */
    head(handler) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        return this.bus[handler].dataBus[0];
    }

    // ========== ACESSO ALEATÓRIO ==========

    /**
     * Verifica se um valor está presente entre os elementos ocupados do bloco.
     *
     * A busca é realizada diretamente sobre a `TypedArray` auxiliar e considera
     * somente o intervalo atualmente ocupado, não toda a capacidade física
     * reservada.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} value - Valor a ser procurado.
     * @returns {boolean} `true` se `value` estiver presente entre os elementos
     * ocupados; caso contrário, `false`.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    has(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];
        return pack.dataBus.subarray(0, pack.occupied).includes(value);
    }

    /**
     * Localiza a primeira ocorrência de um elemento na sequência ocupada do bloco.
     *
     *
     * @param {number} handler - Handler do bloco.
     * @param {number|bigint} searchElement - Elemento a ser localizado.
     * @param {number} [fromIndex=0] - Índice a partir do qual a busca será iniciada.
     * @returns {number} Índice da primeira ocorrência ou `-1` se o
     * elemento não for encontrado ou se o bloco estiver vazio.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    indexOf(handler, searchElement, fromIndex = 0) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];
        return pack.dataBus.subarray(0, pack.occupied).indexOf(searchElement, fromIndex);
    }

    /**
     * Localiza a última ocorrência de um elemento na sequência ocupada do bloco.
     *
     * Por padrão, a busca começa no último elemento ocupado.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number|bigint} searchElement - Elemento a ser localizado.
     * @param {number} [fromIndex=-1] - Índice a partir do qual a busca será iniciada.
     * @returns {number} Índice da última ocorrência ou `-1` se o
     * elemento não for encontrado ou se o bloco estiver vazio.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    lastIndexOf(handler, searchElement, fromIndex = -1) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];
        return pack.dataBus.subarray(0, pack.occupied).lastIndexOf(searchElement, fromIndex);
    }


    /**
    * Retorna o elemento ocupado em um índice baseado em zero.
    *
    * Índices fora do intervalo `[0, occupied)` não são considerados erro e
    * resultam em `undefined`.
    *
    * @param {number} handler - Handler do bloco.
    * @param {number} index - Índice baseado em zero do elemento.
    * @returns {number|undefined} Valor armazenado no índice ou `undefined` se
    * o índice estiver fora da região ocupada.
    * @throws {Error} Se o handler for inválido ou estiver corrompido.
    */
    get(handler, index) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (index < 0 || index >= pack.occupied) return undefined;

        return pack.dataBus[index];
    }

    /**
     * Substitui o valor armazenado em um índice ocupado.
     *
     * A operação não altera a ocupação do bloco. Índices fora do intervalo
     * `[0, occupied)` são ignorados e resultam em `false`.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} index - Índice baseado em zero do elemento.
     * @param {number} value - Novo valor.
     * @returns {boolean} `true` se o valor foi gravado; `false` se o índice
     * estiver fora da região ocupada.
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     */
    set(handler, index, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        if (index < 0 || index >= pack.occupied) return false;

        pack.dataBus[index] = value;
        return true;
    }

    // ============= MISCELÂNEA ===============

    /**
     * Zera a ocupação do bloco e preenche toda a sua capacidade física com
     * um mesmo valor.
     *
     * O preenchimento abrange todos os slots disponíveis, não apenas os
     * elementos atualmente ocupados. Após a operação, o bloco é considerado
     * vazio independentemente do valor utilizado no preenchimento.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} [value=0] - Valor utilizado para preencher todos os slots.
     * @returns {void}
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     */
    clear(handler, value = 0) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        pack.dataBus.fill(value);
        pack.occupied = 0;
    }


    /**
     * Preenche a view tipada usando os limites fornecidos.
     *
     * A operação delega o preenchimento a TypedArray.prototype.fill().
     * Como end tem valor padrão null e é passado explicitamente, ele é
     * convertido para zero pela API nativa; portanto, a chamada padrão
     * normalmente não preenche elementos. Independentemente do intervalo,
     * a implementação define a ocupação como o comprimento total da view.
     *
     * @param {number} handler Handler do bloco.
     * @param {number|bigint} value Valor usado no preenchimento.
     * @param {number} [start=0] Índice inicial.
     * @param {number} [end=pack.dataBus.length] Índice final exclusivo.
     * @returns {void}
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     */
    fill(handler, value, start = 0, end = undefined) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        pack.dataBus.fill(value, start, end);
        pack.occupied = Math.max(pack.occupied, end === undefined ? pack.dataBus.length : Math.min(pack.dataBus.length, end < 0 ? pack.dataBus.length + end : end));
    }

    /**
     * Preenche todos os slots físicos do bloco com um valor e marca toda a
     * capacidade como ocupada.
     *
     * Diferentemente de `clear()`, a operação resulta em um bloco totalmente
     * ocupado.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} value - Valor utilizado no preenchimento.
     * @returns {void}
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     */
    fillAll(handler, value) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        pack.dataBus.fill(value);
        pack.occupied = pack.dataBus.length;
    }

    /**
     * Copia os elementos de uma `Array` ou `TypedArray` para o início do bloco.
     *
     * A quantidade copiada é limitada pela capacidade do bloco. A ocupação é
     * atualizada para o maior valor entre a ocupação anterior e a quantidade
     * efetivamente copiada; portanto, uma chamada a `put()` não reduz a
     * ocupação existente quando recebe uma sequência menor.
     *
     * Para `Array`, somente os primeiros elementos que couberem são copiados.
     * Para `TypedArray`, é utilizado um subarray da origem sem cópia
     * intermediária.
     *
     * @param {number} handler - Handler do bloco.
     * @param {Array|TypedArray} data - Sequência de valores a copiar.
     * @returns {void}
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     * @throws {TypeError} Se `data` não for uma `Array` nem uma `TypedArray`.
     */
    put(handler, data) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        if (!Array.isArray(data) && !isTypedArray(data)) {
            const actual = data?.constructor?.name ?? (data === null ? "null" : typeof data);
            throw new TypeError(`data must be Array or TypedArray, but ${actual} was given.`);
        }

        const length = Math.min(pack.dataBus.length, data.length);

        if (Array.isArray(data)) pack.dataBus.set(data.slice(0, length), 0);
        else pack.dataBus.set(data.subarray(0, length), 0);

        pack.occupied = Math.max(length, pack.occupied);
    }

    /**
    * Retorna uma cópia dos elementos atualmente ocupados pelo bloco.
    *
    * O resultado é uma `TypedArray` do mesmo tipo configurado por
    * `bucketSize`. A capacidade física não ocupada não é incluída no resultado.
    *
    * A operação não expõe diretamente o armazenamento interno:
    * `TypedArray.prototype.slice()` produz uma cópia com armazenamento
    * independente.
    *
    * @param {number} handler - Handler do bloco.
    * @returns {TypedArray} Cópia dos elementos ocupados pelo bloco. Quando
    * o bloco está vazio, retorna uma `TypedArray` vazia do tipo configurado.
    * @throws {Error} Se o handler for inválido ou estiver corrompido.
    */
    pick(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        return pack.dataBus.slice(0, pack.occupied);
    }

/**
     * Executa um callback síncrono com subviews diretas de um ou mais blocos.
     *
     * Os argumentos contêm um ou mais handlers, seguidos por uma função.
     * Cada view cobre somente os elementos ocupados e compartilha o
     * armazenamento do bloco. Os blocos são marcados como emprestados durante
     * a execução e liberados em finally, inclusive se o callback lançar
     * uma exceção. Handlers repetidos não são aceitos.
     *
     * As views não devem ser retidas nem usadas após o retorno do callback.
     *
     * @param {...(number|Function)} args Handlers seguidos pelo callback.
     * @returns {*} Valor retornado pelo callback.
     * @throws {TypeError} Se faltar handler ou callback, ou se o último
     * argumento não for uma função.
     * @throws {Error} Se algum handler não existir, estiver duplicado
     * ou já estiver emprestado.
     */
    withView(...args) {
        if (args.length < 2) throw new TypeError("At least one handler and one callback are required");

        const lastIndex = args.length - 1;
        const callback = args[lastIndex];
        if (typeof callback !== "function") throw new TypeError("callback must be a function");

        const lookup = Object.create(null);
        const acquired = [];
        const views = [];

        try {
            for (let i = 0; i < lastIndex; i++) {
                const handler = args[i];

                if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
                if (Object.hasOwn(lookup, handler)) throw new Error("Duplicate handler");

                const pack = this.bus[handler];
                if (pack.borrowed) throw new Error("Block is already borrowed");

                pack.borrowed = true;
                lookup[handler] = true;
                acquired.push(pack);
                views.push(pack.dataBus.subarray(0, pack.occupied));
            }

            return callback(...views);
        } finally {
            for (let i = 0; i < acquired.length; i++) acquired[i].borrowed = false;
        }
    }
    // ======== CAPACIDADE EM SLOTS ==========

    /**
     * Retorna a capacidade física do bloco em bytes.
     *
     * A capacidade corresponde ao espaço reservado para todos os slots do
     * bloco, independentemente de quantos elementos estejam atualmente
     * ocupados.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number} Capacidade física do bloco, em bytes.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    byteSize(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        return this.bus[handler].dataBus.byteLength;
    }

    /**
     * Retorna a quantidade de elementos atualmente ocupados no bloco.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number} Número de elementos ocupados.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    occupied(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        return this.bus[handler].occupied;
    }

    /**
     * Retorna a capacidade do bloco em número de elementos.
     *
     * O valor corresponde à quantidade total de slots fisicamente reservados,
     * e não à quantidade atualmente ocupada.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number} Número total de slots disponíveis no bloco.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    length(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        return this.bus[handler].dataBus.length;
    }

    /**
     * Verifica se o bloco de memória atingiu sua capacidade de alocação.
     *
     * Um bloco é considerado cheio quando a quantidade de elementos ocupados
     * é igual à sua capacidade total alocada, não restando posições disponíveis
     * para armazenar novos elementos.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {boolean} `true` se o bloco estiver cheio; caso contrário, `false`.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    isFull(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");
        const pack = this.bus[handler];
        return pack.occupied === pack.dataBus.length;
    }

    // ==========Operações entre blocos=============

    /**
     * Copia elementos ocupados de um bloco para o início de outro.
     *
     * A quantidade copiada é o mínimo entre a ocupação da origem, a capacidade
     * do destino e slots. A cópia usa TypedArray.prototype.set(), convertendo
     * os valores conforme o tipo da view de destino. A ocupação do destino
     * passa a ser o maior valor entre a ocupação anterior e a quantidade
     * copiada.
     *
     * @param {number} source Handler do bloco de origem.
     * @param {number} destination Handler do bloco de destino.
     * @param {number} [slots=UNKNOWN] Limite máximo de elementos a copiar.
     * @returns {TypedArray} View tipada do bloco de destino.
     * @throws {Error} Se algum handler não existir ou o destino estiver emprestado.
     */
    copy(source, destination, slots = UNKNOWN) {
        if (!Object.hasOwn(this.bus, source)) throw new Error("Invalid or corrupted handle");
        if (!Object.hasOwn(this.bus, destination)) throw new Error("Invalid or corrupted handle");

        const src = this.bus[source];
        const dest = this.bus[destination];

        if (dest.borrowed) throw new Error("Block is borrowed");

        const count = Math.max(0, Math.min(src.occupied, dest.dataBus.length, slots));

        dest.dataBus.set(src.dataBus.subarray(0, count), 0);
        dest.occupied = Math.max(dest.occupied, count);

        return dest.dataBus;
    }

    /**
     * Copia uma região de elementos dentro do próprio bloco.
     *
     * Os índices são baseados em zero e seguem a semântica de
     * `Array.prototype.copyWithin()`: `target` identifica a posição de destino,
     * `start` a posição inicial da origem e `length` a quantidade máxima de
     * elementos a copiar.
     *
     * Índices negativos são interpretados a partir do fim da capacidade do
     * bloco. Após essa normalização, os índices são limitados à capacidade
     * física. A quantidade copiada também é limitada pelos elementos
     * efetivamente ocupados e pelo espaço disponível a partir de `target`.
     *
     * A operação suporta regiões sobrepostas e pode aumentar a ocupação do
     * bloco quando o intervalo de destino ultrapassar a ocupação atual.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} target - Índice inicial do destino.
     * @param {number} start - Índice inicial da origem.
     * @param {number} length - Número máximo de elementos a copiar.
     * @returns {Uint8Array} O `dataBus` após a operação.
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     */
    copyWithin(handler, target, start, length) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        if (pack.borrowed) throw new Error("Block is borrowed");

        const slots = pack.dataBus.length;

        target = Math.trunc(target);
        start = Math.trunc(start);
        length = Math.trunc(length);

        if (target < 0) target += slots;
        if (start < 0) start += slots;

        target = Math.max(0, Math.min(target, slots));
        start = Math.max(0, Math.min(start, slots));

        length = Math.max(0, Math.min(length, pack.occupied - start, slots - target));

        if (length === 0) return pack.dataBus;

        pack.dataBus.copyWithin(target, start, start + length);
        pack.occupied = Math.max(pack.occupied, target + length);

        return pack.dataBus;
    }

    /**
     * Acrescenta os elementos ocupados de `source` ao final de `target`.
     *
     * A quantidade copiada é limitada pelo número de elementos ocupados na
     * origem e pelo espaço livre restante na capacidade do destino.
     *
     * A operação suporta `target` e `source` referenciando o mesmo bloco.
     * Nesse caso, a cópia é realizada sobre a própria região do bloco e
     * preserva a semântica de sobreposição de `copyWithin()`.
     *
     * @param {number} target - Handler do bloco que receberá os elementos.
     * @param {number} source - Handler do bloco cujos elementos serão
     * acrescentados.
     * @returns {number} Número de elementos efetivamente acrescentados.
     * @throws {Error} Se os handlers forem inválidos, estiverem corrompidos
     * ou o bloco de destino estiver emprestado por withView().
     */
    append(target, source) {
        if (!Object.hasOwn(this.bus, target)) throw new Error("Invalid or corrupted handle");
        if (!Object.hasOwn(this.bus, source)) throw new Error("Invalid or corrupted handle");

        const dest = this.bus[target];
        const src = this.bus[source];

        if (dest.borrowed) throw new Error("Block is borrowed");

        const count = Math.min(dest.dataBus.length - dest.occupied, src.occupied);
        if (count === 0) return 0;

        if (dest === src) {
            dest.dataBus.copyWithin(dest.occupied, 0, count);
        } else {
            dest.dataBus.set(src.dataBus.subarray(0, count), dest.occupied);
        }

        dest.occupied += count;
        return count;
    }

    /**
     * Cria uma cópia independente de um bloco.
     *
     * O tamanho da view original é passado a alloc() como tamanho em bytes.
     * Para tipos com mais de um byte por elemento, a capacidade resultante
     * pode ser menor que a original; nesse caso, set() pode lançar RangeError
     * ao tentar copiar a view inteira. Os elementos da view são copiados,
     * inclusive os que estão fora da região ocupada.
     *
     * O novo bloco recebe um handler próprio.
     *
     * @param {number} handler - Handler do bloco a ser clonado.
     * @returns {number} Handler do novo bloco.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    clone(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        const cloned = this.alloc(pack.dataBus.byteLength, pack.bucketType);
        const clonePack = this.bus[cloned];

        clonePack.dataBus.set(pack.dataBus);
        clonePack.occupied = pack.occupied;

        return cloned;
    }

    /**
     * Troca os objetos de bloco associados a dois handlers.
     *
     * A operação troca as referências armazenadas em bus; não copia dados
     * nem altera os handlers numéricos. Após a troca, cada handler aponta
     * para o objeto de bloco anteriormente associado ao outro handler.
     *
     * @param {number} source Primeiro handler.
     * @param {number} target Segundo handler.
     * @returns {void}
     * @throws {Error} Se algum handler não existir ou qualquer bloco estiver
     * emprestado.
     */
    swap(source, target) {
        if (!Object.hasOwn(this.bus, source)) throw new Error("Invalid or corrupted handle");
        if (!Object.hasOwn(this.bus, target)) throw new Error("Invalid or corrupted handle");

        const packA = this.bus[source];
        const packB = this.bus[target];

        if (packA.borrowed || packB.borrowed) throw new Error("Block is borrowed");

        this.bus[source] = packB;
        this.bus[target] = packA;
    }


    // ============= SERIALIZAÇÃO ==============

    /**
     * Serializa um bloco em um envelope CBOR versão 2.
     *
     * O envelope contém o tipo de bucket, a capacidade em elementos,
     * a ocupação e uma cópia dos elementos ocupados (payload). A codificação
     * é realizada por encode() de cbor-x.
     *
     * @param {number} handler Handler do bloco.
     * @returns {Uint8Array} Dados CBOR serializados.
     * @throws {Error} Se o handler não existir ou os metadados de capacidade
     * ou ocupação forem inconsistentes.
     */
    dump(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        const capacity = pack.dataBus.length;

        if (!Number.isInteger(capacity) || capacity < 2 || capacity > 2 ** 31 || pack.occupied < 0 || pack.occupied > capacity) {
            throw new Error("Cannot serialize a block with invalid metadata");
        }

        const payload = pack.dataBus.slice(0, pack.occupied);

        return encode({
            v: 2,
            bucketType: pack.bucketType,
            capacity,
            occupied: pack.occupied,
            payload
        });
    }

    /**
     * Decodifica um envelope CBOR e recria o bloco serializado.
     *
     * Aceita somente ArrayBuffer ou Uint8Array. Valida a estrutura do envelope,
     * a versão 2, a compatibilidade de bucketType com this.bucketType,
     * a capacidade, a ocupação e o tipo e comprimento do payload. O construtor
     * não inicializa this.bucketType nem this.bucketArray; por isso, em uma
     * instância criada normalmente, a validação de tipo rejeita o envelope
     * antes da alocação. Se essas propriedades forem definidas externamente,
     * a capacidade serializada ainda é passada a alloc() como tamanho em bytes,
     * embora o envelope a registre em elementos.
     *
     * @param {Uint8Array|ArrayBuffer} serialized Buffer com o envelope CBOR.
     * @returns {number} Handler do bloco restaurado.
     * @throws {TypeError} Se a entrada, o envelope ou o payload tiverem
     * tipos ou estruturas inválidos.
     * @throws {Error} Se a versão não for 2 ou o tipo de bucket divergir
     * de this.bucketType (propriedade não inicializada pelo construtor).
     * @throws {RangeError} Se a capacidade ou a ocupação forem inválidas.
     */
    load(serialized) {
        if (!(serialized instanceof ArrayBuffer) && !(serialized instanceof Uint8Array)) {
            throw new TypeError("serialized must be an ArrayBuffer or Uint8Array");
        }

        const envelope = decode(serialized);

        if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
            throw new TypeError("Invalid serialized block envelope");
        }

        if (envelope.v !== 2) throw new Error(`Unsupported serialized block version: ${envelope.v}`);

        if (!BUCKET_MAPPING[envelope.bucketType]) throw new TypeError(`Unsupported bucket type: ${envelope.bucketType}`);
        if (this.bucketSize !== null && envelope.bucketType !== this.bucketSize) {
            throw new Error(`Can't load data, ${this.bucketSize} expected but ${envelope.bucketType} found.`);
        }

        if (!Number.isSafeInteger(envelope.capacity) || envelope.capacity < 2 || envelope.capacity > 2 ** 31) {
            throw new RangeError("Invalid serialized block capacity");
        }

        if (!Number.isSafeInteger(envelope.occupied) || envelope.occupied < 0 || envelope.occupied > envelope.capacity) {
            throw new RangeError("Invalid serialized block occupancy");
        }

        const payload = envelope.payload;

        const mapping = BUCKET_MAPPING[envelope.bucketType];
        const TypedArray = globalThis[`${mapping.type}Array`];
        const bytesPerElement = mapping.bits / 8;
        if (!isTypedArray(payload) || payload.constructor !== TypedArray || payload.length !== envelope.occupied) {
            throw new TypeError(`Invalid payload: expected ${mapping.type}Array with ${envelope.occupied} elements`);
        }

        if (payload.BYTES_PER_ELEMENT !== bytesPerElement || payload.byteLength !== envelope.occupied * bytesPerElement) {
            throw new TypeError("Serialized payload has an invalid element size");
        }

        const handler = this.alloc(envelope.capacity * bytesPerElement, envelope.bucketType);
        const pack = this.bus[handler];

        pack.dataBus.set(payload);
        pack.occupied = envelope.occupied;

        return handler;
    }

    // ========== INTEGRAÇÃO E INGESTÃO DE DADOS ========== 

    /**
     * Carrega dados delegando a operação a um adaptador.
     *
     * O adaptador deve expor uma função load(allocator). Ela é chamada
     * sincronamente com a instância atual do Balloc, e seu valor de retorno
     * é repassado diretamente.
     *
     * @param {FormatAdapter} adapter Adaptador com load(allocator).
     * @returns {*} Valor retornado por adapter.load(this).
     * @throws {TypeError} Se o adaptador não existir ou load não for função.
     */
    loadData(adapter) {
        if (!adapter || typeof adapter.load !== "function") throw new TypeError("adapter must implement load(allocator)");
        return adapter.load(this);
    }

    // ============= UTILITÁRIOS ==============

    /**
     * Método interno obsoleto sem implementação.
     *
     * Não verifica o estado de empréstimo de nenhum bloco.
     *
     * @param {number} headerAddress Parâmetro legado, sem efeito.
     * @returns {undefined}
     * @private
     * @deprecated
     */
    assertNotBorrowed(headerAddress) {
    }

    /**
     * Método interno obsoleto sem implementação.
     *
     * Não verifica a existência de views emprestadas.
     *
     * @returns {undefined}
     * @private
     * @deprecated
     */
    assertNoActiveViews() {
    }

    /**
     * Método interno obsoleto sem implementação.
     *
     * Não decodifica handlers nem preenche o objeto de saída.
     *
     * @param {number} handler Parâmetro legado, sem efeito.
     * @param {Metadata} out Parâmetro legado, sem efeito.
     * @returns {undefined}
     * @private
     * @deprecated
     */
    extractMetadata(handler, out) {
    }

    /**
     * Método interno obsoleto sem implementação.
     *
     * Não calcula cookies de validação.
     *
     * @param {number} addr Parâmetro legado, sem efeito.
     * @param {number} gen Parâmetro legado, sem efeito.
     * @returns {undefined}
     * @private
     * @deprecated
     */
    bakeCookie(addr, gen) {
    }

    /**
     * Método obsoleto sem implementação.
     *
     * Não existe lista de regiões recicláveis nesta implementação.
     *
     * @returns {undefined}
     * @deprecated
     */
    recycleCount() {
     }

    /**
     * Propriedade obsoleta sem implementação.
     *
     * Não calcula bytes recicláveis nesta implementação.
     *
     * @returns {undefined}
     * @deprecated
     */
    get recycleBytes() {
    }

    /**
     * Propriedade obsoleta sem implementação.
     *
     * Não calcula bytes alocados nesta implementação.
     *
     * @returns {undefined}
     * @deprecated
     */
    get allocatedBytes() {
    }

    /**
     * Propriedade obsoleta sem implementação.
     *
     * Não calcula bytes não alocados nesta implementação.
     *
     * @returns {undefined}
     * @deprecated
     */
    get unallocatedBytes() {
    }

    /**
     * Propriedade obsoleta sem implementação.
     *
     * Não calcula uma razão de fragmentação nesta implementação.
     *
     * @returns {undefined}
     * @deprecated
     */
    get fragmentationRatio() {
    }

}