/** Listas locais curtas, já em minúsculas e sem acento. Não substituem os valores conhecidos: só ajudam. */
const set = (text: string): ReadonlySet<string> => new Set(text.trim().split(/\s+/));

export const PARTICLES = set('da de do das dos di del e d van von');

/** Palavras de ligação e verbos do dia a dia: nunca são nome e encerram um nome ou endereço. */
export const STOPWORDS = set(`
a o as os um uma uns umas de do da dos das no na nos nas em para pra pro pros pras por pelo pela pelos pelas com sem sob sobre entre ate desde
e ou que qual quais como quando onde porque pq pois mas porem se nao nem sim ja ainda mais menos muito muita muitos muitas pouco pouca
agora hoje ontem amanha sempre nunca tambem so aqui ali la ai isso isto esse essa esses essas este esta estes estas aquele aquela aquilo
eu tu voce voces vc vcs ele ela eles elas nos me te lhe lhes meu minha meus minhas seu sua seus suas nosso nossa nossos nossas dele dela deles delas
ser sou es e somos sao era eram foi foram fui seria estar estou esta estamos estao estava estavam esteve ter tenho tem temos tinha tinham teve
haver ha havia houve ir vou vai vamos vao ia fazer faco faz fazem fez fiz feito poder posso pode podem podia poderia
querer quero quer queremos queria gostaria gostaríamos gosto gosta precisar preciso precisa precisam precisamos precisava
dizer digo diz disse falar falei fala falou ver vejo viu vi saber sei sabe dar dou da deu deram vir vem veio vieram ficar fico fica ficam ficou ficava
pedir peco pede pediu pedi solicito solicita solicitou solicitei solicitamos informo informa informou informar comunico requer requeiro venho
moro mora moram morava resido reside trabalho trabalha trabalhava estuda estudo estudava nasceu nasci nascido nascida anda usa uso usava toma tomo sofre recebe recebo
caiu cai caindo quebrou quebra perdeu perdi perde passou passa passo chegou chega saiu sai abriu abre fechou fecha ligou liga ligo comprou compra vende vendeu
autoriza autorizo assina assino assinou aguarda aguardo consta segue seguem encaminho encaminha encaminhou declara declaro afirma afirmou relata relatou reclama reclamou
chama chamo chamado chamada morreu faleceu casou separou mudou muda bateu cortou corta existe existem acontece aconteceu continua comecou parou
paga pagou pago devo deve devem frequenta completa completou espera esperando conhece conheco acho acha quis sera seja fosse tiver
favor obrigado obrigada ola oi bom boa dia tarde noite ajuda ajude tudo todo toda todos todas nada algo alguem ninguem outro outra outros outras mesmo mesma
cada qualquer antes depois durante perto longe dentro fora frente atras lado cima baixo acima abaixo atraves contra conforme segundo mediante perante
disponivel falta faltando informado informada preenchido preenchida nenhum nenhuma vazio
primeiro primeira segunda terceiro terceira ultimo ultima novo nova novos novas velho velha maior menor melhor pior
`);

/** Palavras comuns do atendimento e da administração. */
export const COMMON = set(`
prefeitura prefeito prefeita vice municipio municipal municipais estadual federal nacional publico publica publicos publicas governo estado uniao camara vereador vereadora
secretaria secretario secretarias secretariado departamento diretoria diretor diretora divisao setor gerencia gerente coordenacao coordenador coordenadora gabinete procuradoria procurador controladoria ouvidoria assessoria assessor comissao conselho tribunal ministerio fundo fundacao autarquia instituto consorcio
servidor servidora servidores funcionario funcionaria atendente fiscal agente tecnico tecnica engenheiro engenheira arquiteto arquiteta professor professora motorista medico medica enfermeiro enfermeira advogado advogada contador contadora pedreiro pedreira diarista autonomo autonoma aposentado aposentada desempregado desempregada comerciante agricultor agricultora produtor produtora estudante dono dona empresario empresaria sindico sindica presidente gestor gestora pregoeiro
cidadao cidada cidadaos municipe municipes morador moradora moradores proprietario proprietaria inquilino inquilina responsavel requerente solicitante interessado interessada contribuinte usuario usuaria titular representante vizinho vizinha vizinhos vizinhanca pessoa pessoas gente senhor senhora senhores familia familiar crianca criancas idoso idosa idosos homem mulher mulheres bebe jovem adolescente
pai mae filho filha filhos filhas irmao irma avo avos neto neta esposa esposo marido companheiro companheira sogro sogra genro nora cunhado cunhada tio tia primo prima sobrinho sobrinha padrasto madrasta enteado enteada namorado namorada parente parentes amigo amiga
nome sobrenome apelido cadastro documento documentos cpf rg cnpj cnh cep nis sus telefone celular whatsapp email endereco protocolo processo pedido pedidos numero codigo senha conta cartao
servico servicos solicitacao requerimento requisicao memorando oficio parecer despacho portaria decreto lei leis edital contrato contratos licitacao pregao dispensa inexigibilidade homologacao ata termo referencia nota notas fiscal anexo anexos artigo inciso paragrafo clausula relatorio laudo certidao declaracao alvara licenca autorizacao comprovante atestado procuracao estudo preliminar tecnico justificativa minuta mapa riscos
contratada contratante contratacao fornecedor empresa empresas empenho orcamento valor valores preco precos pagamento taxa taxas imposto impostos iptu iss itbi boleto guia divida ativa parcela parcelamento desconto isencao real reais multa
obra obras servicos planejamento administracao financas fazenda educacao saude assistencia social cultura esporte esportes lazer turismo agricultura meio ambiente ambiental habitacao transporte transportes transito mobilidade urbana urbano urbanos rural desenvolvimento economico tecnologia inovacao seguranca defesa civil compras juridico juridica controle interno interna recursos humanos politicas
poda arvore arvores galho galhos mato capina rocada lixo entulho coleta limpeza buraco buracos asfalto calcada calcadas meio fio esgoto agua luz lampada lampadas poste postes iluminacao vazamento bueiro boca lobo sinalizacao placa placas semaforo lombada terreno terrenos lote lotes imovel imoveis casa casas predio muro cerca portao telhado garagem quintal carro carros moto motos veiculo veiculos caminhao onibus van ambulancia trator maquina maquinas equipamento equipamentos
animal animais cachorro cachorros gato gatos cao caes cavalo gado boi vaca galinha dengue mosquito rato ratos cobra barulho som musica festa festas evento eventos feira feiras show campo futebol bola quadra jogo jogos campeonato
flor flores rosa rosas jardim horta plantas planta grama arbusto pinheiro ipe folha folhas raiz raizes tronco sombra fio fios fiacao rede eletrica energia perigo risco queda chuva chuvas vento temporal enchente alagamento barro lama poeira terra pedra pedras areia cascalho brita cimento concreto
matricula vaga vagas aluno aluna alunos turma serie turno manha integral creche curso cursos aula aulas uniforme merenda
consulta consultas exame exames remedio remedios vacina vacinas cirurgia tratamento doenca doente autista diabetico diabetica hipertenso cadeirante deficiente gravida gestante especial especiais especialista
urgente urgencia emergencia problema problemas situacao motivo assunto descricao observacao observacoes duvida informacao informacoes resposta resultado prazo data hora horas horario dias mes meses ano anos semana semanas vez vezes metro metros quilometro km
janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro segunda terca quarta quinta sexta sabado domingo
branco branca preto preta azul verde vermelho vermelha amarelo amarela cinza cor cores grande pequeno pequena alto alta baixa antigo antiga central norte sul leste oeste direito direita esquerdo esquerda
brasil brasileiro brasileira parana estado pais mundo sanepar copel correios caixa banco bolsa auxilio beneficio beneficios programa projeto projetos sistema digiurban internet site aplicativo portal
prezado prezada prezados atenciosamente cordialmente cordiais saudacoes att sr sra srs dr dra exmo ilmo ilustrissimo excelentissimo grato grata deus
igreja capela mercado mercadinho loja lojas padaria farmacia posto bar restaurante oficina borracharia salao banca comercio esquina quadras fundos sobrado apartamento apto bloco andar sala galpao barracao local locais lugar regiao localidade comunidade interior zona area areas distrito centro cidade cidades
carlinhas carros carro carta cartas marca marcas marinha madeira ferreiro pedra parte partes ponto pontos porta portas pauta mania barco barcos canto cantos tantos tanto regiao santo santa dor dores favorável contrario contraria doador doadora voluntario voluntaria cliente paciente
proprio propria alugada alugado proximo proxima sozinho sozinha casado casada solteiro solteira viuvo viuva separado separada velhos doentes
foto fotos arquivo arquivos imagem lista item itens quantidade tipo categoria nivel modelo unidade total geral administrativo administrativa permanente ordinario extraordinario dotacao
`);

/** Depois delas, um nome costuma ser de lugar ("rua José Silva", "escola Maria Clara"). */
export const PLACE = set(`
rua avenida av travessa alameda rodovia estrada praca escola colegio cmei emei creche bairro jardim vila parque ubs hospital maternidade ginasio estadio
ponte viaduto condominio residencial loteamento conjunto sao santo santa cemiterio terminal biblioteca teatro museu lago rio corrego represa bosque cidade municipio
`);

export const STREETS = set('rua avenida av travessa alameda rodovia rod estrada beco viela servidao praca ladeira');

export const RELATIONS = set(`
pai mae filho filha filhinho filhinha irmao irma avo vo vovo neto neta esposa esposo marido mulher companheiro companheira sogro sogra genro nora cunhado cunhada
tio tia primo prima sobrinho sobrinha padrasto madrasta enteado enteada namorado namorada vizinho vizinha amigo amiga bebe dependente patrao patroa chefe crianca
`);

/** Tratamento: aceita palavra desconhecida em minúsculas depois ("dona josicleide"). */
export const TITLES_STRONG = set('sr sra dona senhor senhora dr dra doutor doutora tia tio compadre comadre');
/** Cargo: só aceita nome da lista ou com maiúscula. */
export const TITLES_WEAK = set(`
seu prof professor professora servidor servidora vereador vereadora padre pastor pastora enfermeira enfermeiro agente fiscal motorista diretor diretora secretario coordenador coordenadora
gerente engenheiro engenheira arquiteto arquiteta advogado advogada requerente interessado interessada solicitante contribuinte proprietario proprietaria inquilino inquilina aluno aluna paciente
familia cidadao cidada municipe responsavel chefe prefeito prefeita medico medica procurador procuradora assinado ass at
`);

export const FIRST_NAMES = set(`
maria jose ana joao antonio francisco carlos paulo pedro lucas luiz luis marcos gabriel rafael daniel marcelo bruno eduardo felipe raimundo rodrigo manoel manuel mateus matheus andre fernando fabio leonardo gustavo guilherme leandro tiago thiago anderson ricardo marcio jorge sebastiao alexandre roberto edson diego vitor victor sergio claudio diogo henrique joaquim renato vinicius caio igor hugo otavio davi david miguel arthur heitor bernardo samuel theo enzo lorenzo benicio nicolas joaquina
adriana juliana marcia fernanda patricia aline sandra camila amanda bruna jessica leticia julia luciana vanessa mariana gabriela vera larissa claudia beatriz luana rita sonia renata eliane josefa simone natalia cristiane carla debora rosangela jaqueline rosana daniela marlene terezinha teresinha tereza teresa raimunda andreia lucia fabiana regina angela raquel rafaela joana luzia elaine daniele daniella danielle michele michelle silvia marta marli sueli tatiana viviane monica roseli rosemeire rosimeire rosely cristina helena alice laura isabel isabela isabella manuela sofia sophia valentina heloisa livia lorena cecilia eloa antonella yasmin sarah sara rebeca nicole emanuelly emanuele ester esther agatha elisa eduarda giovana giovanna fatima
aparecida cida benedita benedito sebastiana geralda geraldo severino severina expedito expedita osvaldo oswaldo osmar osmarina valdemar waldemar valdir waldir valdeci valdecir valmir vilmar vilma wilma wilson nelson milton nilton ailton adilson edilson gilson jailson jefferson everton cleiton cleyton clayton wellington washington wesley weslei wagner vagner walter valter william willian wiliam alisson alison alan allan alex alexandra alexsandro aleksandro alessandra alessandro
adao ademar ademir adelaide adelia adelina adelino adriano agnaldo aguinaldo alberto albertina alcides alfredo alicia almir altair alvaro amado amadeu amelia anabela anderlei andrea andressa andreza angelica angelina anita anselmo antenor antonia aparecido ariane ariel arlete arlindo armando arnaldo artur augusta aurelio barbara bartolomeu betania bianca breno brenda caetano carina karina carmem carmen carolina caroline cassia cassio catarina celia celina celio celso cesar cicero cicera cintia cinthia clarice clarissa claudete claudinei cleide cleber kleber clemente cleonice cleusa clovis conrado cristiano cristovao dalva damiao danilo dario debora deise denilson denise dener dionisio dirce dirceu djalma domingas donizete donizeti douglas edgar edilaine edileusa edimar edinaldo edinho edivaldo edmar edmilson edmundo edna eduardo elaine elcio elena eleonora elias eliana eliete eliezer eliseu eliza elizabete elizabeth elisabete ellen eloi eloisa elton elza emerson emilia emilio enilda enrique erica erika ernesto estela estevao eugenia eugenio eulalia euclides eunice eurides eva evandro evelyn everaldo ezequiel fabiano fabiola fabricio felicia fernandinho filipe firmino flavia flavio francisca francielle franciele frederico genivaldo genilson genesio genilda george gerson getulio gilberto gilda gilmar giulia gislaine glauber gleice graziela graziele guiomar haroldo helio heloise henry hilda horacio humberto iara yara ines inacio iolanda yolanda iracema irene irineu isaac isaias isadora ismael israel itamar ivan ivana ivanilda ivete ivo ivone izabel izabela izaura jacira jacques jair jaime jaine jairo janaina jandira jane janete janice jean jenifer jennifer jeremias jeronimo joel joelma johnny jonas jonatas jonathan jonatan jordana josiane josias josue josenildo joselito josemar josivaldo jucelino judite juliano juliete julio juraci jurandir juvenal kaique kaio karen karla katia kauan kaua kelly kevin laercio laercio lais lara laercio leila leo leonor leopoldo levi lidia lilian lindomar lineu lourdes lourival lourenco luan lucelia lucinda luciano lucio lucimar lucimara lucineia ludmila luisa luiza luzinete madalena magali magda manoela mara marcela marcelino marcello marciano margarete margarida mariano marilda marilene marilia marilza marina marinalva mario marisa mariza marisete maristela marlon marluce mateo mauricio mauro maximiliano mayara maiara melissa micaela michel miguel milena mirella miriam mirian moacir moises murilo nadia nadir nair napoleao natanael nathalia natasha neide neiva neusa neuza newton nicole nilda nilza nilson nivaldo noemi noemia norberto norma odair odete olavo olga olivia omar ondina orlando osmar osni oscar osorio otacilio otilia pablo palmira pamela paola patrick paula paulina paulino petronio priscila quiteria rachel raul reginaldo reinaldo renan renato ricarda rildo rivaldo robson rogerio romario romeu romildo romulo ronaldo ronan roney rosaria rosario rosalia rosalina rosane roselene roseane roselaine rosenilda rosilda rosilene rubens ruan rui ruth rute sabrina salete samanta samantha samara sandro saulo selma sheila sidnei sidney silas silvana silvano silvio simao soraia stefany stephanie sthefany suelen suellen suzana susana tais thais taina tania tatiane telma tomas thomas tobias ulisses ursula valdete valdinei valdomiro valentim valeria valerio valquiria walquiria vanda wanda vanderlei wanderley vania vandeir veronica vicente virginia vitoria viviana vivian wallace waldomiro wellinton yago iago yuri iuri zacarias zelia zenaide zilda zuleica
ze zeca zezinho chico chiquinho toninho tonho tiao joaozinho joaninha pedrinho paulinho carlinhos luizinho marquinhos aninha mariazinha beto betinho nando nandinho duda bia juca neia tina edu rafa gabi carol manu dudu cadu guto nilo
taina cauã iracy jurema moema peri ubirajara ubiratan kleiton klaus helga ingrid astrid otto fritz hans olga ivanir ivani neuci dorival darci darcy delcio delfina dilma edite edith elvira ermelinda esmeralda etelvina generosa germano godofredo hermes hermínio herminio honorato honorina idalina irma isaura izidoro joselia jovelina laurindo laurinda leocadia leonel leonilda leontina ligia luciene maicon maico mikaela naiara nathan noah odilon olimpio onofre osias pascoal porfirio policarpo ramiro ramon rosimar rubia rufino saturnino silvestre teodoro teofilo tarcisio tarcila ubaldo urbano valdivia veridiana zeferino zulmira
`);

/** Também são palavras comuns: sozinhas só contam com outra pista (contexto, sobrenome). */
export const AMBIGUOUS_FIRST = set(`
rosa vitoria gloria luz flora linda aurora clara branca perola jade iris violeta conceicao graca socorro esperanca neves penha bento franco maximo justo modesto leal angelo patricio salvador
natal domingos augusto marco celeste serena nazare mercedes margarida irma generosa urbano amado israel george jordao lia sol estrela mel gil dores fe prudente clemente valente victoria santo pascoal nilo ivo
silvestre eva jade magnolia camelia hortencia dalia soledade pilar amparo consolacao
`);

export const SURNAMES = set(`
silva santos oliveira souza sousa rodrigues ferreira alves pereira lima gomes ribeiro carvalho almeida lopes soares fernandes vieira barbosa martins nascimento araujo melo mello cardoso teixeira correia correa cavalcante cavalcanti dantas monteiro moura mendes freitas batista borges goncalves gonsalves nunes moreira miranda machado andrade nogueira marques medeiros azevedo siqueira guimaraes figueiredo tavares farias brito bezerra moraes morais sampaio xavier peixoto queiroz vasconcelos fonseca amaral aguiar bittencourt bitencourt bueno camargo chaves coelho cordeiro coutinho cunha damasceno dutra esteves evangelista fagundes falcao ferraz ferrari figueira fontes fraga furtado galvao garcia gusmao lacerda leite macedo maciel maia magalhaes marinho matos mattos menezes meneses meireles moreno mota motta muniz novaes novais padilha paiva paixao pacheco pimentel pires portela prado proenca quadros rabelo ramalho rangel rezende resende saldanha salles sales santana sant santiago saraiva seixas serafim sequeira simoes sobral sodre tavora teles telles toledo torres trindade valadares vargas veloso viana vianna vidal vilela zanetti schmidt schneider muller becker weber wagner hoffmann kowalski nowak rossi bianchi romano russo colombo
abreu albuquerque alcantara alencar amorim anjos antunes assis assuncao avelar avila barreto barros bastos bernardes boaventura bonfim botelho bragança braganca brandao caldeira calixto camilo carneiro castilho castro conceicao cruz domingues duarte escobar espindola estevam feitosa felix figueredo filgueiras freire frota gama godoy goes goulart gouveia guedes hipolito holanda jardim jesus junqueira lisboa lobato loureiro lucena luna malta marcondes marinho mesquita moraes neto junior filho sobrinho neves noronha ornelas parreira passos paz penteado peres perez pessoa porto prates quintana quintino reis rios rocha roldao sa salgado sanches santanna serra severo tenorio trevisan urbano valente valle vasques veiga ventura viegas villela zago
`);

/** Sobrenomes que são palavra comum: nunca contam sozinhos. */
export const AMBIGUOUS_SURNAMES = set(`
rosa campos costa dias pinto ramos rocha flores leao lobo nobre reis rios serra silveira barros barreto castro cruz neves passos paz pessoa porto prado mota leite machado coelho carneiro cordeiro pinheiro pereira oliveira carvalho nogueira figueira
jardim jesus anjos assis assuncao conceicao bastos caldeira camilo felix gama goes holanda junior filho neto sobrinho lisboa luna malta sa sales salgado santos santana sant santiago torres trindade valente valle vargas veiga ventura vidal fontes ferraz furtado franco marques martins mendes moreno paixao quadros rangel romano russo chaves bueno brito batista evangelista figueiredo nascimento monteiro miranda maia melo macedo ribeiro teles sol luz pedra pedreira parreira portela falcao freire frota guedes pena penha severo serafim urbano ferrari colombo santanna cunha palma palmeira rico salles couto porto
`);

/** Sobrenomes que, apesar de também serem palavra, quase sempre são de pessoa. */
export const USUALLY_SURNAMES = set('pereira oliveira carvalho nogueira santos santana martins mendes marques ribeiro monteiro figueiredo melo macedo guedes brito miranda teles silveira');

const COMMON_SHAPE =
  /(?:cao|coes|sao|soes|mente|mento|mentos|dade|dades|ada|ado|adas|ados|ido|ida|idos|idas|ando|endo|indo|ista|eiro|eira|eiros|eiras|avel|ivel|ivo|iva|ivos|ivas|oso|osa|osos|osas|ante|ente|antes|entes|ncia|ancia|agem|agens|ario|aria|orio|oria|ico|ica|icos|icas|ismo|ura|ou|ei|ava|avam|aram|eram|iram|er|ir|or|ora|ores)$|(?<!m)ar$/;

/** Terminações de termo administrativo: valem mesmo com maiúscula ("Homologação", "Contratante"). */
const NOUN_SHAPE = /(?:cao|coes|sao|soes|mento|mentos|dade|dades|ncia|ncias|agem|agens|tivo|tiva|tivos|tivas|ismo|mente|avel|ivel|ado|ada|ados|adas|ante|ente|antes|entes|orio|oria|ario|ico|ica)$/;

export const isStop = (word: string): boolean => STOPWORDS.has(word);
export const isVocabulary = (word: string): boolean => STOPWORDS.has(word) || COMMON.has(word) || PLACE.has(word);
export const isFirstName = (word: string): boolean => FIRST_NAMES.has(word) || AMBIGUOUS_FIRST.has(word);
export const isSureFirstName = (word: string): boolean => FIRST_NAMES.has(word) && !AMBIGUOUS_FIRST.has(word) && !isVocabulary(word);
export const isSurname = (word: string): boolean => SURNAMES.has(word) || AMBIGUOUS_SURNAMES.has(word);
export const isSureSurname = (word: string): boolean =>
  USUALLY_SURNAMES.has(word) || (SURNAMES.has(word) && !AMBIGUOUS_SURNAMES.has(word) && !isVocabulary(word));
export const isListedName = (word: string): boolean => isFirstName(word) || isSurname(word);
export const isAmbiguousName = (word: string): boolean =>
  isVocabulary(word) || AMBIGUOUS_FIRST.has(word) || (AMBIGUOUS_SURNAMES.has(word) && !USUALLY_SURNAMES.has(word));
/** Palavra comum pela lista ou pela terminação ("instalação", "quebrado"). */
export const looksCommon = (word: string): boolean =>
  !FIRST_NAMES.has(word) && !SURNAMES.has(word) && (isVocabulary(word) || COMMON_SHAPE.test(word));
/** O mesmo, para palavra escrita com maiúscula no meio da frase. */
export const looksLikeTerm = (word: string): boolean =>
  !FIRST_NAMES.has(word) && !SURNAMES.has(word) && (isVocabulary(word) || NOUN_SHAPE.test(word));
