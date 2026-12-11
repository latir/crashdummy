/**
 * Common words for the duplication check (spec §7): general English plus the everyday vocabulary
 * of software work. A content word missing from this list (a tool, package or product name, an
 * acronym, a number) is distinctive: two sentences that differ in one never match. The list only
 * has to be good enough for rewording; a word left out costs recall, never precision.
 */
export const COMMON_WORDS = `
able about above absolute accept access accident according account accurate achieve across act
action active actual actually add added addition additional address adjust admin advance advantage
advice affect after afternoon again against age agent ago agree ahead aim air alert align alive
allow almost alone along already alright alter alternative although always amount analysis analyze
ancient anger angle animal annotate announce annual another answer anyone anything anyway anywhere
apart appear append apply approach appropriate approval approve area argue argument arise arm around
arrange arrive art article ask aspect assert assign assume attach attempt attention author automatic
automatically available average avoid aware away awkward back background backward bad balance ban
bar base basic basis batch bear beat beautiful became because become bed before begin beginning
behalf behave behavior behaviour behind belief believe belong below beneficial benefit best better
between beyond big bind bit black blank block blue board body bold book boolean border both bottom
bound boundary box branch brand break brief bright bring broad broken brown buffer bug build builder
building built bulk bundle burn business busy button buy cache calculate call called calm came camp
can cancel candidate capable capacity capital capture card care careful carefully carry case cast
catch category cause caution cell center central certain chain challenge chance change channel
chapter character charge chart cheap check checklist child choice choose chosen chunk circle cite
city claim clarify class clean cleanup clear clearly click client close closely cloud code coding
collect collection color colour column combine come comfortable command comment commit committed
common communicate community company compare comparison compatible compile complete completely
complex component compose concept concern concise condition confidence config configuration
configure confirm conflict connect connection consider consistent constant constraint construct
consume contain container content context continue contract contribute control convention convert
copy core correct correctly cost could count couple course cover crash create creation credential
critical cross current currently custom customer cut cycle daily damage danger dark data database
date day dead deal debug decide decision declare decrease deep default defer define definition
degree delay delete deliver demand depend dependency deploy deployment deprecate deprecated describe
description design desire detail detect determine develop developer development device diff
difference different difficult digit direct direction directly directory disable discuss display
distinct divide doc document documentation domain door double doubt down download draft draw drive
drop due duplicate during duty dynamic each eager early easy edge edit editor effect effective
effort either element else elsewhere email embed emit empty enable encode encounter end endpoint
enforce engine enough ensure enter entire entirely entity entry environment equal error escape
especially essential establish estimate even event ever every everyone everything everywhere exact
exactly example except exception exclude execute exist existing expand expect expected expensive
experience explain explicit explicitly export expose express extend extension external extra
extract face fact factor fail failure fair fall false familiar far fast fault favor favour feature
feed feel fetch few field figure file fill filter final finally find fine finish fire first fit fix
flag flat flow focus folder follow following font force forget form formal format forward found
frame free fresh friend front full fully function functional further future gain gate gather
general generate generic get give given global goal good grant graph great green group grow guard
guess guide guideline hand handle handler happen happy hard hash head header health heavy help
helper hidden hide high highlight history hit hold home hook host hour however huge human idea
identify identity ignore image immediately impact implement implementation import important improve
include incoming increase indent independent index indicate individual info inform information
initial inline inner input insert inside install instance instruction integer integration intend
interface internal introduce invalid invoke involve isolate issue item job join judge just keep key
kind know knowledge known label lack language large last late later latest launch layer layout lazy lint
lead leak learn least leave left legacy length less let letter level library life light like likely
limit line link list listen literal little live load local locate location lock log logic long
look loop loose lose loss lot low lower machine main maintain major make manage manual many map mark
match matter maximum mean meaning measure meet member memory mention merge message meta method
middle might migrate migration mind minimal minimum minor minute miss missing mistake mock mode model
modern modify module moment money month more most move much multiple name narrow native natural
near nearly necessary need negative nest nested network never new next nice night node noise none
normal note nothing notice now null number object obvious occur offer often old once one online open
operation option optional order ordinary organize origin original other otherwise outcome outer
output outside overall override owner page pair panel parallel parameter parent parse part partial
particular pass past patch path pattern pause pay peer pending people per perform performance
period permission person phase pick piece pin pipeline place plain plan platform play please plugin
point policy poll pool poor popular port portion position positive possible post potential power
practice prefer preference prefix prepare present preserve press pretty prevent preview previous
primary print prior priority private probably problem procedure proceed process produce product
production profile program progress project promise prompt proper properly property propose protect
provide public publish pull pure purpose push put quality query question queue quick quickly quiet
quite random range rare rate rather raw reach read readable reader ready real reason receive recent
recommend record recover red reduce refactor refer reference reflect refresh region register
regular reject relate relative release relevant reliable rely remain remember remote remove rename
render repeat replace reply report repository represent request require required requirement reset
resolve resource respect respond response rest restore restrict result retain retry return reuse
review revert rewrite right risk role room root round route row rule run running runtime safe safety
same sample save say scale scan schema scope score screen script search second secret section secure
security see seem select self send sense sensitive separate sequence serious serve server service
session set setting setup several shape share sharp short should show side sign signal silent
similar simple simply since single site situation size skip slow small smart snapshot soft software
solid solution solve some someone something sometimes soon sort source space special specific
specify speed split stable stack stage standard start state statement static status stay step still
stop storage store story straight strategy stream strict string strong structure style subject
submit success successful suggest suite summary support suppose sure surface switch symbol sync
syntax system table tag take target task team technical tell temporary term test text than thing
think third though through throw tight time timeout tiny title today together token tool top topic
total touch trace track trade transform tree trigger trim trivial true trust try turn type typical
under underlying understand unique unit unknown unless unlike until unused update upgrade upload
upper usage use useful user usual usually valid validate value variable various verb verify version
via view visible visit wait walk want warn warning watch way weak web week weight well what while
white whole wide width will window wire wish within without word work worker workflow world worry
worth would wrap write writer wrong year yellow yes yet zero
`;
