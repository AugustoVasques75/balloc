import { encode, decode } from 'cbor-x';

/**
 * Flag indicando valor inválido ou desconhecido.
 */
const UNKNOWN = 0xFFFFFFFF >>> 0;

/**
 * Tamanhos e tipos de bucket válidos. 
 * Somente tamanhos 8, 16, 32 e 64 bits são suportados para tipos inteiros e 
 * Somente tamanhos 16, 32 e 64 bits são suportados para floats.
 * Somente tipos de dados são suportados:
 * u = usigned integer
 * i = signed integer
 * f = float
 * 
 * Sintaxe do identificador de bucket:
 * 
 * [Tamanho em bits][tipo de dados]
 * 
 * Exemplos:
 * Um bucket inteiro não sinalizado de 32-bits: 32u
 * Um bucket inteiro sinalizado de 64-bits: 64i
 * 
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
 * Flag de endianness do sistema.
 *
 * Detecta se o sistema é Little Endian, o que afeta
 * a ordem de bytes em operações DataView.
 */
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;


/**
 * Formato dos metadados.
 *
 * [32bits address][32bits occupied][8bits capacity][8bits cookie][8bits flags][40bits reserved]
 *
 *
 * Total: 16 bytes
 */
const HEADER_SIZE = 16 >>> 0;
const ADDRESS_OFFSET = 0 >>> 0;
const OCCUPIED_OFFSET = 4 >>> 0;
const CAPACITY_OFFSET = 8 >>> 0;
const COOKIE_OFFSET = 9 >>> 0;
const FLAGS_OFFSET = 10 >>> 0;

/**
 * Flags:
 * bit 0: VIEW_LOCK
 */
const VIEW_LOCK = 1 >>> 0;


const ROTATE_32BITS = 4294967296;
const CLAMP_11BITS = 0x7FF >>> 0;

/**
 * Estrutura contendo os metadado codificados num handler.
 * 
 * @typedef {Object} Metadata
 * @property {number} byteCapacity - A capacidade em bytes do bloco de memória.
 * @property {number} capacityExponent - A capacidade do bloco de memória expresso como exponte de base dois.
 * @property {number} dataAddress - Endereço do bloco de memória dentro do dataBus.
 * @property {number} generation - Geração cujo o handler pertence.
 * @property {number} headerAddress - Endereço do header dentro do controlBus.
 * @property {number} occupied - Número de elementos ocupados no bloco.
 * @property {number} borrowed - Flag indicando se o foi o bloco foi emprestado por withView().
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
 * @property {(allocator: Balloc) => number} load - Carrega os dados no alocador
 * e retorna o handler correspondente.
 */

/**
 * Echo Stack Dual Bus Bump Allocator with ReBump GC.
 */
export default class Balloc {

    /**
     * 
     * 
     * @param {number} [size=16] tamanho maximo em bytes dum novo barramento, se for null o limite é 0x80000000 bytes.
     */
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
        this.holes = [];
        this.lastHandler = 0 >>> 0;

    }



    // ========== ALOCAÇÃO ==========

    /*
     * @param {number} [size=16] - Tamanho em bytes que o bloco deve comportar. Deve ser um inteiro seguro no intervalo [2, this.maxByteSize].
     * @returns {number} Handler que identifica o bloco alocado.
     * @throws {RangeError} Se `size` estiver fora do intervalo permitido.
     * @throws {Error} Se for necessário expandir o `dataBus` enquanto houver algum bloco emprestado por withView().
     */
/**
     * Aloca um bloco de memória e retorna seu handler.
     *
     * size define o tamanho do ArrayBuffer em bytes. A view tipada é
     * selecionada por bucketType e contém a quantidade de elementos
     * compatível com esse tamanho de buffer. Se a instância tiver
     * bucketSize definido, ele prevalece sobre bucketType.
     *
     * Handlers liberados são reutilizados antes da criação de um novo
     * identificador.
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
        if (!Number.isSafeInteger(size) || size < 2 || size >= this.maxByteSize) throw new RangeError(`Parameter size must be in range [2, ${this.maxByteSize}] but size is ${size}`);

        const newHandler = this.holes.length > 0 ? this.holes.pop() : ++this.lastHandler;
        const newPack = this.bus[newHandler] = Object.create(null);

        newPack.bucketType = bucketType;
        newPack.dataBuffer = new ArrayBuffer(size);
        newPack.dataBus = new globalThis[`${BUCKET_MAPPING[newPack.bucketType].type}Array`](newPack.dataBuffer);
        newPack.occupied = 0;
        newPack.borrowed = 0;

        return newHandler;
    }

    /**
     * Expande a capacidade de um bloco.
     *
     * @param {number} handler - Handler do bloco a ser expandido.
     * @param {number} [newSize=null] Novo tamanho do bloco.
     * @returns {void}
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco
     * estiver emprestado por withView(). Também ocorre se a expansão exigir
     * remapeamento do dataBus enquanto houver outro bloco emprestado.
     * @throws {AggregateError} Se a capacidade já tiver atingido o limite
     * máximo suportado.
     */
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
        const newCapacity = Math.min(newSize ?? oldCapacity * 2, this.maxByteSize);

        if (!Number.isSafeInteger(newCapacity) || newCapacity <= oldCapacity) {
            throw new RangeError("Invalid reallocation size");
        }

        const newBuffer = new ArrayBuffer(newCapacity * pack.dataBus.BYTES_PER_ELEMENT);
        const newDataBus = new globalThis[`${pack.bucketType}Array`](newBuffer);

        newDataBus.set(pack.dataBus.subarray(0, pack.occupied));

        pack.dataBuffer = newBuffer;
        pack.dataBus = newDataBus;
        pack.dataAdapter = new DataView(newBuffer);
        pack.writer = pack.dataAdapter[`set${pack.bucketType}`].bind(pack.dataAdapter);
        pack.reader = pack.dataAdapter[`get${pack.bucketType}`].bind(pack.dataAdapter);
    }

    /**
     * Reduz um bloco à menor capacidade em potência de dois capaz de comportar
     * seus elementos ocupados, preservando seu endereço e handler.
     *
     * Se o bloco estiver no topo do dataBus, dataPointer será recuado.
     * Caso contrário, a cauda liberada será dividida em regiões de potências
     * de dois, e cada região será devolvida à lista de reciclagem.
     *
     * @param {number} handler - Handler do bloco a ser reduzido.
     * @returns {void}
     * @throws {Error} Se o handler for inválido, estiver corrompido ou estiver
     * emprestado por withView().
     */
/**
     * Reduz a capacidade do bloco para uma quantidade calculada a partir
     * de sua ocupação.
     *
     * A nova capacidade é a menor potência de dois que comporta os elementos
     * ocupados, com mínimo de dois elementos. Um novo ArrayBuffer é criado,
     * os elementos ocupados são copiados e o armazenamento do bloco é
     * substituído. Não há reciclagem de regiões nem compactação de heap.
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
        const newCapacity = Math.max(2, 32 - Math.clz32(Math.max(2, pack.occupied) - 1));

        if (!Number.isSafeInteger(newCapacity) || newCapacity >= oldCapacity) {
            throw new RangeError("Invalid reallocation size");
        }

        const newBuffer = new ArrayBuffer(newCapacity * pack.dataBus.BYTES_PER_ELEMENT);
        const newDataBus = new globalThis[`${pack.bucketType}Array`](newBuffer);

        newDataBus.set(pack.dataBus.subarray(0, pack.occupied));

        pack.dataBuffer = newBuffer;
        pack.dataBus = newDataBus;
        pack.dataAdapter = new DataView(newBuffer);
        pack.writer = pack.dataAdapter[`set${pack.bucketType}`].bind(pack.dataAdapter);
        pack.reader = pack.dataAdapter[`get${pack.bucketType}`].bind(pack.dataAdapter);
    }

/**
     * Libera um bloco e disponibiliza seu handler para reutilização.
     *
     * Remove a entrada de bus e insere o handler em holes. Não há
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
        this.holes.push(handler);
    }
    // ========== RECICLAGEM ==========

    /**
     * [OBSOLETO]
     * Insere uma região livre na lista de reciclagem.
     *
     * A lista é organizada por capacidade em bytes. Para cada capacidade, o
     * valor armazenado é um `Uint32Array` cuja posição zero contém a quantidade
     * de endereços registrados e as posições seguintes contêm os endereços das
     * regiões livres:
     *
     *     [count, address1, address2, ...]
     *
     * Quando a página fica cheia, seu buffer é expandido para o dobro da
     * capacidade atual.
     *
     * @param {number} capacity - Capacidade da região livre, em bytes.
     * @param {number} address - Endereço inicial da região no `dataBus`.
     * @returns {void}
     * @private
     * @deprecated
     */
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
     * [OBSOLETO]
     * Remove uma região livre da lista de reciclagem.
     *
     * A busca é feita pela capacidade exata solicitada. Quando existe uma
     * página correspondente, o último endereço registrado é removido da
     * página e retornado, implementando a reciclagem como uma pilha LIFO.
     *
     * @param {number} capacity - Capacidade desejada, em bytes.
     * @returns {number} Endereço inicial de uma região reciclável ou `UNKNOWN`
     * quando não existe uma região com a capacidade solicitada.
     * @private
     * @deprecated
     */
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
     * [OBSOLETO]
     * 
     * Compacta o `dataBus` por meio do algoritmo ReBump.
     *
     * Percorre sequencialmente os headers registrados no `controlBus` e copia
     * as regiões ainda válidas para um novo `dataBus`, eliminando os espaços
     * livres existentes entre elas. O endereço de cada bloco sobrevivente é
     * atualizado no respectivo header.
     *
     * A ordem dos blocos no `controlBus` é preservada. Os dados internos de
     * cada bloco também são preservados integralmente, incluindo sua capacidade
     * reservada e sua ocupação atual.
     *
     * Ao final da compactação:
     * - todas as regiões recicláveis são eliminadas;
     * - `dataPointer` passa a apontar para o primeiro byte após o último bloco
     *   vivo;
     * - o `dataBus` passa a representar um heap contíguo para os blocos ativos.
     *
     * A complexidade de controle é O(n), onde `n` é o número de headers
     * percorridos. O custo efetivo de movimentação de memória também depende
     * do volume de bytes pertencente aos blocos vivos.
     *
     * @returns {void}
     * @throws {Error} Se houver algum bloco emprestado por withView().
     * @deprecated
     */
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
     * [OBSOLETO]
     * [!!! USO INTERNO, NÃO USE NO SEU CÓDIGO !!!]
     * Expande o `dataBus` para o dobro de sua capacidade atual.
     *
     * O buffer subjacente é transferido para um `ArrayBuffer` maior, preservando
     * os dados existentes. Todas as views associadas ao buffer são recriadas
     * para referenciar o novo armazenamento.
     *
     * @returns {void}
     * @throws {Error} Se houver algum bloco emprestado por withView().
     * @throws {RangeError} Se a capacidade do `dataBus` já tiver excedido o
     * limite máximo suportado.
     * @private
     * @deprecated
     */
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
     * [OBSOLETO]
     * [!!! USO INTERNO, NÃO USE NO SEU CÓDIGO !!!]
     * Expande o `controlBus` para o dobro de sua capacidade atual.
     *
     * O buffer subjacente é transferido para um `ArrayBuffer` maior, preservando
     * os headers existentes. O `controlAdapter` é recriado para referenciar
     * o novo armazenamento.
     *
     * @returns {void}
     * @throws {RangeError} Se a capacidade atual do `controlBus` já tiver
     * excedido o limite máximo suportado.
     * @private
     * @deprecated
     */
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
     * Remove o último elemento ocupado do bloco e o retorna.
     *
     * A ocupação é decrementada antes da leitura do elemento removido. Os
     * bytes correspondentes não são limpos e permanecem na região alocada,
     * mas deixam de fazer parte da sequência ocupada.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number|undefined} Valor removido ou `undefined` se o bloco
     * estiver vazio.
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     */
/**
     * Lê o elemento no índice atual de ocupação e decrementa a ocupação.
     *
     * A implementação acessa dataBus[occupied] antes de reduzir occupied;
     * portanto, não lê o último elemento ocupado pela convenção usual de
     * índices baseados em zero. Quando o bloco está vazio, a ocupação também
     * é decrementada.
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

        return pack.dataBus[pack.occupied--];
    }

    /**
     * Retorna o último elemento ocupado sem removê-lo.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number|undefined} Último valor ocupado ou `undefined` se o
     * bloco estiver vazio.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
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
     * Insere um elemento no início da sequência ocupada.
     *
     * Os elementos atualmente ocupados são deslocados uma posição para a
     * frente e `value` é gravado na primeira posição. A operação exige uma
     * posição livre na capacidade do bloco.
     *
     * O custo da operação é proporcional ao número de elementos ocupados,
     * pois os dados precisam ser deslocados.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} value - Valor a ser inserido.
     * @returns {boolean} `true` se o valor foi inserido; `false` se o bloco
     * estiver cheio.
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     */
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
     * Remove o primeiro elemento ocupado do bloco e o retorna.
     *
     * Os elementos restantes são deslocados uma posição em direção ao início
     * da região ocupada. A capacidade física do bloco permanece inalterada.
     *
     * O custo da operação é proporcional ao número de elementos deslocados.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number|undefined} Primeiro valor removido ou `undefined` se o
     * bloco estiver vazio.
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     */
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
     * Retorna o primeiro elemento ocupado sem removê-lo.
     *
     * @param {number} handler - Handler do bloco.
     * @returns {number|undefined} Primeiro valor ocupado ou `undefined` se o
     * bloco estiver vazio.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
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
     * Preenche um intervalo de slots do bloco com um valor.
     *
     * O intervalo utiliza índices baseados em zero e segue a convenção
     * `[start, end)`, portanto `start` é inclusivo e `end` é exclusivo.
     * Quando `end` não é informado, o preenchimento se estende até o fim da
     * capacidade física do bloco.
     *
     * A ocupação do bloco passa a ser `end`, inclusive quando o intervalo
     * preenchido se estende além da ocupação anterior.
     *
     * @param {number} handler - Handler do bloco.
     * @param {number} value - Valor utilizado no preenchimento.
     * @param {number} [start=0] - Índice inicial, inclusivo.
     * @param {number|null} [end=null] - Índice final, exclusivo. Quando
     * omitido ou `null`, utiliza a capacidade total do bloco.
     * @returns {void}
     * @throws {Error} Se o handler for inválido, estiver corrompido ou o bloco estiver emprestado por withView().
     * @throws {RangeError} Se `start` ou `end` estiver fora dos limites da
     * capacidade, ou se `start > end`.
     */
/**
     * Preenche a view tipada usando os limites fornecidos.
     *
     * A operação segue a semântica de TypedArray.prototype.fill() para
     * start e end. Independentemente do intervalo preenchido, a implementação
     * define a ocupação como o comprimento total da view.
     *
     * @param {number} handler Handler do bloco.
     * @param {number|bigint} value Valor usado no preenchimento.
     * @param {number} [start=0] Índice inicial.
     * @param {number|null} [end=null] Índice final; null equivale ao argumento
     * omitido e preenche até o fim da view.
     * @returns {void}
     * @throws {Error} Se o handler não existir ou o bloco estiver emprestado.
     */
    fill(handler, value, start = 0, end = null) {
        if (!Object.hasOwn(this.bus, handler)) {
            throw new Error("Invalid or corrupted handle");
        }

        const pack = this.bus[handler];

        if (pack.borrowed) {
            throw new Error("Block is borrowed");
        }

        pack.dataBus.fill(value, start, end);
        pack.occupied = pack.dataBus.length;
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
    * A operação não expõe diretamente o armazenamento interno: o método
    * utiliza `TypedArray.prototype.slice()`, produzindo uma nova view com
    * armazenamento independente.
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
    * Copia elementos ocupados de um bloco para outro.
    *
    * A cópia começa no primeiro elemento de `source` e no primeiro slot de
    * `destination`. A quantidade efetivamente copiada é limitada pelo número de
    * elementos ocupados na origem, pela capacidade física do destino e pelo
    * limite especificado em `slots`.
    *
    * A ocupação do destino é elevada, quando necessário, para abranger os
    * elementos copiados. A capacidade do destino não é alterada.
    *
    * A operação utiliza `Uint8Array.prototype.copyWithin()` sobre o `dataBus`,
    * portanto o retorno é o próprio `Uint8Array` que representa o barramento
    * de dados.
    *
    * @param {number} source - Handler do bloco de origem.
    * @param {number} destination - Handler do bloco de destino.
    * @param {number} [slots=UNKNOWN] - Número máximo de elementos a copiar.
    * `UNKNOWN` representa o valor sentinela utilizado para não impor um
    * limite adicional.
    * @returns {Uint8Array} O `dataBus` após a operação.
    * @throws {Error} Se os handlers forem inválidos, estiverem corrompidos
    * ou o bloco de destino estiver emprestado por withView().
    */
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
     * O novo bloco possui a mesma capacidade física e a mesma ocupação do
     * bloco original. Todos os bytes da região reservada, incluindo posições
     * atualmente não ocupadas, são copiados.
     *
     * O novo bloco recebe um novo handler e permanece sujeito às regras
     * normais de alocação e reciclagem.
     *
     * @param {number} handler - Handler do bloco a ser clonado.
     * @returns {number} Handler do novo bloco.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
    clone(handler) {
        if (!Object.hasOwn(this.bus, handler)) throw new Error("Invalid or corrupted handle");

        const pack = this.bus[handler];
        const cloned = this.alloc(pack.dataBus.length, pack.bucketType);
        const clonePack = this.bus[cloned];

        clonePack.dataBus.set(pack.dataBus);
        clonePack.occupied = pack.occupied;

        return cloned;
    }

    /**
     * Troca as regiões de dados associadas a dois blocos.
     *
     * A operação troca entre os headers os endereços das regiões, suas
     * capacidades e suas ocupações. Os handlers permanecem inalterados:
     * depois da operação, cada handler continua identificando seu próprio
     * header, mas esse header passa a descrever a região que anteriormente
     * pertencia ao outro bloco.
     *
     * Nenhum dado é copiado no `dataBus`; somente os metadados dos dois
     * headers são modificados.
     *
     * @param {number} source - Handler do primeiro bloco.
     * @param {number} target - Handler do segundo bloco.
     * @returns {void}
     * @throws {Error} Se os handlers forem inválidos, estiverem corrompidos
     * ou qualquer um dos blocos estiver emprestado por withView().
     */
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
     * Serializa o conteúdo e os metadados de um bloco de memória.
     *
     * O método extrai os dados ocupados do bloco por meio de `pick()`,
     * agrupa-os junto com informações de capacidade e tipo de palavra
     * em um envelope de dados e os codifica utilizando o formato CBOR.
     *
     * @param {number} handler - Handler do bloco a ser serializado.
     * @returns {Uint8Array} Um buffer contendo os dados serializados do bloco.
     * @throws {Error} Se o handler for inválido ou estiver corrompido.
     */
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
     * Restaura um bloco de memória a partir de dados serializados.
     *
     * Decodifica o envelope CBOR, valida se o tipo de palavra do dado
     * serializado é compatível com a instância atual do alocador e aloca
     * um novo bloco com a capacidade necessária para acomodar o conteúdo.
     * Em seguida, os dados e a ocupação original são restaurados no novo bloco.
     *
     * @param {Uint8Array|ArrayBuffer} serialized - Buffer contendo os dados serializados.
     * @returns {number} Handler do novo bloco recriado.
     * @throws {Error} Se o tipo de palavra do dado decodificado divergir do configurado no alocador.
     */
/**
     * Decodifica um envelope CBOR e recria o bloco serializado.
     *
     * Aceita somente ArrayBuffer ou Uint8Array. Valida a estrutura do envelope,
     * a versão 2, a compatibilidade de bucketType com this.bucketType,
     * a capacidade, a ocupação e o tipo e comprimento do payload. Em seguida,
     * aloca um novo bloco e restaura os elementos e a ocupação.
     *
     * @param {Uint8Array|ArrayBuffer} serialized Buffer com o envelope CBOR.
     * @returns {number} Handler do bloco restaurado.
     * @throws {TypeError} Se a entrada, o envelope ou o payload tiverem
     * tipos ou estruturas inválidos.
     * @throws {Error} Se a versão não for 2 ou o tipo de bucket divergir
     * de this.bucketType.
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

        if (envelope.bucketType !== this.bucketType) {
            throw new Error(`Can't load data, ${this.bucketType} expected but ${envelope.bucketType} found.`);
        }

        if (!Number.isSafeInteger(envelope.capacity) || envelope.capacity < 2 || envelope.capacity > 2 ** 31) {
            throw new RangeError("Invalid serialized block capacity");
        }

        if (!Number.isSafeInteger(envelope.occupied) || envelope.occupied < 0 || envelope.occupied > envelope.capacity) {
            throw new RangeError("Invalid serialized block occupancy");
        }

        const payload = envelope.payload;

        if (!isTypedArray(payload) || payload.constructor !== this.bucketArray || payload.length !== envelope.occupied) {
            throw new TypeError(`Invalid payload: expected ${this.bucketType}Array with ${envelope.occupied} elements`);
        }

        if (payload.BYTES_PER_ELEMENT !== this.wordSize || payload.byteLength !== envelope.occupied * this.wordSize) {
            throw new TypeError("Serialized payload has an invalid element size");
        }

        const handler = this.alloc(envelope.capacity, envelope.bucketType);
        const pack = this.bus[handler];

        pack.dataBus.set(payload);
        pack.occupied = envelope.occupied;

        return handler;
    }

    // ========== INTEGRAÇÃO E INGESTÃO DE DADOS ========== 

    /**
     * Carrega dados por meio de um adaptador especializado.
     *
     * O adaptador recebe esta instância e utiliza sua API pública para alocar
     * e preencher os blocos necessários. A organização e a interpretação dos
     * dados são responsabilidade exclusiva do adaptador; o Balloc apenas
     * delega a operação e retorna o handler produzido.
     *
     * A operação é síncrona. O adaptador deve concluir a ingestão antes de
     * retornar e é responsável por reverter suas próprias alocações caso
     * ocorra uma falha durante o carregamento.
     *
     * @param {FormatAdapter} adapter - Adaptador que implementa load(allocator).
     * @returns {number} Handler retornado pelo adaptador.
     * @throws {TypeError} Se o adaptador não implementar o método load().
     * @throws {Error} Se o adaptador recusar a infraestrutura subscrita.
     */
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
     * [OBSOLETO]
     * Impede operações de modificação sobre um bloco emprestado.
     *
     * Verifica a flag VIEW_LOCK no header associado ao endereço informado.
     *
     * @param {number} headerAddress - Endereço do header no controlBus.
     * @returns {void}
     * @throws {Error} Se o bloco estiver emprestado por withView().
     * @deprecated
     * @private
     */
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
     * [OBSOLETO]
     * Impede operações que substituem ou remanejam o dataBus
     * enquanto existir algum segmento emprestado.
     *
     * @returns {void}
     * @throws {Error} Se existir algum bloco emprestado por withView().
     * @private
     * @deprecated
     */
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
     * [USO INTERNO][OBSOLETO]
     * Decodifica os metadados associados a um handler.
     *
     * O handler é dividido em geração e endereço do header. O cookie armazenado
     * no header é então recalculado para validar a combinação; somente após
     * essa validação os metadados são lidos.
     *
     * Os campos decodificados são escritos no objeto `out`, que é retornado
     * pela própria função. O objeto pode ser reutilizado entre chamadas para
     * evitar novas alocações.
     *
     * @param {number} handler - Handler a ser decodificado e validado.
     * @param {Metadata} out - Objeto que receberá os metadados decodificados.
     * @returns {Metadata} A mesma referência fornecida em `out`.
     * @throws {Error} Se o cookie do header não corresponder ao handler ou
     * se o handler não identificar um header válido.
     * @private
     * @deprecated
     */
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
     * [USO INTERNO][OBSOLETO]
     * Calcula o cookie de validação de um header.
     *
     * O cookie é derivado do endereço do header e dos 11 bits da geração por
     * meio de fast hash.
     * O resultado é reduzido para 8 bits.
     *
     * O valor zero é reservado como indicador de header inválido; por isso,
     * quando o cálculo produz zero, o método retorna `1`.
     *
     * O cookie não constitui um mecanismo criptográfico. Sua finalidade é
     * detectar handlers inválidos, stale ou corrompidos dentro do modelo de
     * gerenciamento de memória do alocador.
     *
     * @param {number} addr - Endereço do header.
     * @param {number} gen - Geração associada ao handler. Somente os 11 bits
     * menos significativos são considerados.
     * @returns {number} Cookie de 8 bits no intervalo [1, 255].
     * @private
     * @deprecated
     */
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
     * Retorna a quantidade de regiões atualmente armazenadas na lista de
     * reciclagem.
     *
     * Cada região corresponde a um bloco liberado que não pôde ser devolvido
     * diretamente ao topo do `dataBus` e, portanto, permanece disponível para
     * reutilização por uma alocação futura de capacidade idêntica.
     *
     * @returns {number} Número de regiões livres mantidas em `recycle`.
     * @deprecated
     */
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
     * Retorna o total de bytes pertencentes às regiões atualmente armazenadas
     * na lista de reciclagem.
     *
     * O valor é calculado somando a capacidade de cada região livre multiplicada
     * pela quantidade de regiões registradas para aquela capacidade.
     *
     * @returns {number} Número de bytes ocupados por regiões recicláveis.
     * @deprecated
     */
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
     * Retorna a quantidade de bytes alocados que não pertencem às regiões
     * atualmente recicláveis.
     *
     * O valor é obtido subtraindo do avanço total do `dataPointer` os bytes
     * pertencentes às regiões livres mantidas em `recycle`.
     *
     * @returns {number} Número de bytes associados às regiões não recicláveis
     * dentro da área já utilizada pelo `dataBus`.
     * @deprecated
     */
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
     * Retorna a quantidade de bytes ainda não utilizada no topo do `dataBus`.
     *
     * Esse espaço corresponde à região entre `dataPointer` e o final da
     * capacidade atualmente reservada para o buffer.
     *
     * @returns {number} Número de bytes disponíveis após `dataPointer`.
     * @deprecated
     */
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
     * Retorna a razão entre a memória reciclável e a área de heap utilizada.
     *
     * A métrica considera como fragmentação as regiões livres mantidas em
     * `recycle` e utiliza `dataPointer` como denominador. Quando nenhum byte
     * foi utilizado pelo heap, o resultado é zero.
     *
     * O valor não representa a fração de toda a capacidade do `dataBus`, mas
     * especificamente a proporção de bytes recicláveis dentro da área já
     * percorrida pelo bump pointer.
     *
     * @returns {number} Razão de fragmentação no intervalo [0, 1] em condições
     * normais de operação.
     * @deprecated
     */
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