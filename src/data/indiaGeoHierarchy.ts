import { INDIA_STATES_AND_DISTRICTS, getStateCenter } from './indiaLocations';

export interface TalukaReference {
  taluka: string;
  villageCount: number;
  villages: string[];
  pincodes: string[];
  center?: { lat: number; lng: number };
}

export interface DistrictHierarchyReference {
  district: string;
  state: string;
  center: { lat: number; lng: number };
  talukas: TalukaReference[];
}

const t = (
  taluka: string,
  villageCount: number,
  villages: string[],
  pincodes: string[],
  lat?: number,
  lng?: number
): TalukaReference => ({
  taluka,
  villageCount,
  villages,
  pincodes,
  ...(lat !== undefined && lng !== undefined ? { center: { lat, lng } } : {}),
});

export const GUJARAT_DISTRICTS_HIERARCHY: DistrictHierarchyReference[] = [
  {
    state: 'Gujarat',
    district: 'Ahmedabad',
    center: { lat: 23.0225, lng: 72.5714 },
    talukas: [
      t('Ahmedabad City', 15, ['Navrangpura', 'Satellite', 'Maninagar', 'Bopal', 'Vastrapur', 'Naroda', 'Chandkheda', 'Gota'], ['380001', '380009', '380015', '380054', '380058', '382481'], 23.0225, 72.5714),
      t('Daskroi', 65, ['Aslali', 'Bareja', 'Bavla Road', 'Kathwada', 'Bakrol', 'Jetalpur', 'Kuha'], ['382425', '382427', '382430', '382433'], 22.928, 72.603),
      t('Sanand', 68, ['Sanand Town', 'Changodar', 'Bol', 'Khoraj', 'Zamp', 'Virochannagar'], ['382110', '382213'], 22.9916, 72.3812),
      t('Bavla', 47, ['Bavla Town', 'Bagodara', 'Kalyangadh', 'Chiyada', 'Rupal'], ['382220', '382230'], 22.8364, 72.3646),
      t('Dholka', 71, ['Dholka Town', 'Koth', 'Vautha', 'Saragwala', 'Simej'], ['382225', '382240'], 22.7351, 72.4418),
      t('Viramgam', 68, ['Viramgam Town', 'Hansalpur', 'Vithalapur', 'Karkathal', 'Zezra'], ['382150'], 23.1243, 72.0543),
      t('Dhandhuka', 66, ['Dhandhuka Town', 'Fedra', 'Zanzarka', 'Tagadi'], ['382460'], 22.3712, 71.987),
      t('Dholera', 34, ['Dholera SIR', 'Pipli', 'Bhimtalav', 'Hebatpur'], ['382455'], 22.2489, 72.1932),
      t('Detroj-Rampura', 56, ['Detroj', 'Rampura', 'Kanz', 'Sadra'], ['382120'], 23.368, 72.186),
      t('Mandal', 41, ['Mandal Town', 'Vinchhan', 'Sitapur', 'Trent'], ['382130'], 23.2856, 71.9182),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Amreli',
    center: { lat: 21.6015, lng: 71.2204 },
    talukas: [
      t('Amreli', 71, ['Amreli Town', 'Chital', 'Lath', 'Vankiya', 'Keriyanagas'], ['365601', '365620'], 21.6015, 71.2204),
      t('Babra', 57, ['Babra Town', 'Chavand', 'Garni', 'Kariyana'], ['365421'], 21.8492, 71.3046),
      t('Bagasara', 34, ['Bagasara Town', 'Hadala', 'Munjiasar', 'Jethiyavadar'], ['365440'], 21.4876, 70.9531),
      t('Dhari', 82, ['Dhari Town', 'Chalala', 'Garmali', 'Sarasiya'], ['365640', '365630'], 21.3267, 71.0268),
      t('Jafrabad', 42, ['Jafrabad Town', 'Nageshri', 'Lunsapur', 'Timbi'], ['365540'], 20.8648, 71.3679),
      t('Khambha', 58, ['Khambha Town', 'Dedan', 'Tulsishyam', 'Nana Visavadar'], ['365650'], 21.1489, 71.2412),
      t('Kunkavav Vadia', 46, ['Vadia', 'Kunkavav', 'Tori', 'Anida'], ['365450', '365480'], 21.6731, 70.8224),
      t('Lathi', 49, ['Lathi Town', 'Damnagar', 'Akala', 'Kansara'], ['365430', '365220'], 21.7252, 71.3909),
      t('Lilia', 37, ['Lilia Mota', 'Krankach', 'Bhoringda'], ['365535'], 21.5038, 71.3911),
      t('Rajula', 72, ['Rajula Town', 'Dungar', 'Pipavav', 'Kovaya'], ['365560', '365550'], 21.0459, 71.4375),
      t('Savarkundla', 80, ['Savarkundla Town', 'Vijpadi', 'Jesar Road', 'Badhada'], ['364515', '364522'], 21.339, 71.3025),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Anand',
    center: { lat: 22.5645, lng: 72.9289 },
    talukas: [
      t('Anand', 42, ['Anand City', 'Vallabh Vidyanagar', 'Karamsad', 'Bakrol', 'Vasad', 'Chikhodra'], ['388001', '388120', '388325', '388306'], 22.5645, 72.9289),
      t('Anklav', 33, ['Anklav Town', 'Bhetasi', 'Umeta', 'Navli'], ['388510'], 22.3712, 73.0124),
      t('Borsad', 65, ['Borsad Town', 'Bhadran', 'Dabhou', 'Pamol', 'Kankapura'], ['388540', '388530'], 22.4112, 72.8981),
      t('Khambhat', 59, ['Khambhat Town', 'Tarapur Road', 'Shakarpur', 'Undel'], ['388620'], 22.3133, 72.619),
      t('Petlad', 57, ['Petlad Town', 'Dharmaj', 'Sojitra Road', 'Nar', 'Sunav'], ['388450', '388430'], 22.4737, 72.7998),
      t('Sojitra', 25, ['Sojitra Town', 'Piplav', 'Malataj', 'Dabhou'], ['387240'], 22.5407, 72.7192),
      t('Tarapur', 42, ['Tarapur Town', 'Galiyana', 'Indranaj', 'Valli'], ['388180'], 22.4902, 72.6524),
      t('Umreth', 36, ['Umreth Town', 'Ode', 'Bhalej', 'Dakor Road'], ['388220', '388210'], 22.6997, 73.1149),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Aravalli',
    center: { lat: 23.4643, lng: 73.2988 },
    talukas: [
      t('Modasa', 105, ['Modasa Town', 'Tintoi', 'Sardoi', 'Sakariya'], ['383315'], 23.4643, 73.2988),
      t('Bayad', 120, ['Bayad Town', 'Sathamba', 'Demai', 'Choila'], ['383325'], 23.2256, 73.2143),
      t('Bhiloda', 165, ['Bhiloda Town', 'Shamlaji', 'Lusadiya', 'Torda'], ['383245', '383355'], 23.7604, 73.2374),
      t('Dhansura', 65, ['Dhansura Town', 'Vadagam', 'Akrund', 'Ramos'], ['383310'], 23.3474, 73.2089),
      t('Malpur', 96, ['Malpur Town', 'Helodar', 'Ubhran', 'Jitpur'], ['383345'], 23.3563, 73.4494),
      t('Meghraj', 128, ['Meghraj Town', 'Isari', 'Kasana', 'Rellawada'], ['383350'], 23.5037, 73.5059),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Banaskantha',
    center: { lat: 24.1724, lng: 72.4346 },
    talukas: [
      t('Palanpur', 118, ['Palanpur City', 'Gadh', 'Chitrasani', 'Chadotar', 'Kanodar'], ['385001', '385515'], 24.1724, 72.4346),
      t('Deesa', 150, ['Deesa City', 'Bhildi', 'Jherda', 'Agthala', 'Dhunsol'], ['385535', '385530'], 24.2585, 72.1907),
      t('Dhanera', 78, ['Dhanera Town', 'Nenava', 'Khimat', 'Samarwada'], ['385310'], 24.5137, 72.0252),
      t('Tharad', 132, ['Tharad Town', 'Rah', 'Vav Road', 'Piluda'], ['385565'], 24.3941, 71.6285),
      t('Vav', 121, ['Vav Town', 'Suigam Road', 'Tadav', 'Mavsari'], ['385575'], 24.3612, 71.5035),
      t('Danta', 184, ['Danta Town', 'Ambaji', 'Hadad', 'Navawas'], ['385120', '385110'], 24.1942, 72.7679),
      t('Vadgam', 109, ['Vadgam Town', 'Chhapi', 'Megal', 'Memadpur'], ['385410', '385210'], 24.0842, 72.4872),
      t('Kankrej', 103, ['Shihori', 'Thara', 'Un', 'Khariya'], ['385550', '385555'], 23.9522, 71.8832),
      t('Dantiwada', 56, ['Dantiwada', 'Panthawada', 'Nandotra', 'Nilpur'], ['385505'], 24.3248, 72.3418),
      t('Amirgadh', 69, ['Amirgadh', 'Iqbalgadh', 'Dhanpura', 'Virampur'], ['385130'], 24.3935, 72.6422),
      t('Bhabhar', 54, ['Bhabhar Town', 'Abasana', 'Karela', 'Mitha'], ['385320'], 24.0835, 71.5949),
      t('Deodar', 76, ['Deodar Town', 'Makdala', 'Raiya', 'Duchakwada'], ['385330'], 24.1011, 71.7717),
      t('Lakhani', 48, ['Lakhani Town', 'Agthala', 'Jasana', 'Gela'], ['385535'], 24.3752, 71.9765),
      t('Suigam', 46, ['Suigam Town', 'Morwada', 'Nada Bet', 'Bharadava'], ['385570'], 24.1618, 71.3635),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Bharuch',
    center: { lat: 21.7051, lng: 72.9959 },
    talukas: [
      t('Bharuch', 92, ['Bharuch City', 'Zadeshwar', 'Bholav', 'Nabipur', 'Palej'], ['392001', '392011', '392220'], 21.7051, 72.9959),
      t('Ankleshwar', 60, ['Ankleshwar City', 'GIDC Ankleshwar', 'Kosamba Road', 'Hajat'], ['393001', '393002'], 21.6264, 73.0152),
      t('Jambusar', 82, ['Jambusar Town', 'Kavi', 'Sarod', 'Amod Road'], ['392150'], 22.0548, 72.8016),
      t('Amod', 52, ['Amod Town', 'Sarbhan', 'Kervada', 'Ochhan'], ['392110'], 21.9949, 72.8698),
      t('Vagra', 68, ['Vagra Town', 'Dahej', 'Vilayat', 'Atali'], ['392140', '392130'], 21.8442, 72.8453),
      t('Jhagadia', 166, ['Jhagadia Town', 'Rajpardi', 'GIDC Jhagadia', 'Umalla'], ['393110', '393115'], 21.7165, 73.1518),
      t('Valia', 96, ['Valia Town', 'Netrang Road', 'Vagalkhod', 'Sodha'], ['393135'], 21.5646, 73.1965),
      t('Hansot', 46, ['Hansot Town', 'Ilav', 'Aniyadara', 'Sajod'], ['393030'], 21.5844, 72.8087),
      t('Netrang', 95, ['Netrang Town', 'Kambodiya', 'Chaswad', 'Dharoli'], ['393130'], 21.6373, 73.3688),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Bhavnagar',
    center: { lat: 21.7645, lng: 72.1519 },
    talukas: [
      t('Bhavnagar', 58, ['Bhavnagar City', 'Chitra', 'Nari', 'Vartej', 'Kaliyabid'], ['364001', '364002', '364004'], 21.7645, 72.1519),
      t('Sihor', 79, ['Sihor Town', 'Songadh', 'Sanosara', 'Tana'], ['364240', '364250'], 21.7186, 71.9565),
      t('Mahuva', 132, ['Mahuva Town', 'Bagdana', 'Talgajarda', 'Kalsar'], ['364290', '364145'], 21.0933, 71.7706),
      t('Talaja', 113, ['Talaja Town', 'Alang', 'Trapaj', 'Datha'], ['364140', '364150'], 21.3512, 72.0365),
      t('Palitana', 92, ['Palitana Town', 'Gheti', 'Hanol', 'Nondhanvadar'], ['364270'], 21.5226, 71.8256),
      t('Gariadhar', 50, ['Gariadhar Town', 'Paravdi', 'Damrala', 'Panchtobra'], ['364505'], 21.5421, 71.5829),
      t('Ghogha', 47, ['Ghogha Town', 'Kuda', 'Avaniya', 'Tansa'], ['364110'], 21.6828, 72.2816),
      t('Vallabhipur', 58, ['Vallabhipur Town', 'Chamardi', 'Navagam', 'Pati'], ['364310'], 21.8835, 71.8831),
      t('Umrala', 42, ['Umrala Town', 'Dhola', 'Timbi', 'Ranghola'], ['364330', '364320'], 21.8424, 71.8077),
      t('Jesar', 43, ['Jesar Town', 'Bila', 'Kobadiya', 'Ratanpar'], ['364510'], 21.3774, 71.6085),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Botad',
    center: { lat: 22.1715, lng: 71.6636 },
    talukas: [
      t('Botad', 53, ['Botad Town', 'Paliyad', 'Turkha', 'Lathidad'], ['364710', '364720'], 22.1715, 71.6636),
      t('Gadhada', 74, ['Gadhada Town', 'Dhasa', 'Nana Umarda', 'Tatam'], ['364750', '364730'], 21.9693, 71.5772),
      t('Barwala', 29, ['Barwala Town', 'Salangpur', 'Kundal', 'Rojid'], ['382450'], 22.1558, 71.8866),
      t('Ranpur', 34, ['Ranpur Town', 'Khas', 'Kumbhara', 'Devaliya'], ['382245'], 22.3627, 71.7037),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Chhota Udaipur',
    center: { lat: 22.3046, lng: 74.0132 },
    talukas: [
      t('Chhota Udaipur', 142, ['Chhota Udaipur Town', 'Tejgadh', 'Rangpur', 'Zoz'], ['391165'], 22.3046, 74.0132),
      t('Bodeli', 139, ['Bodeli Town', 'Alipura', 'Tandalja', 'Chalamali'], ['391135'], 22.2683, 73.7131),
      t('Jetpur Pavi', 214, ['Pavi Jetpur', 'Suskal', 'Kalarani', 'Kadvakuva'], ['391160'], 22.3455, 73.8404),
      t('Kavant', 132, ['Kavant Town', 'Panvad', 'Hafeshwar', 'Rendi'], ['391170'], 22.0942, 74.0518),
      t('Naswadi', 216, ['Naswadi Town', 'Tanakhla', 'Gadboriyad', 'Pala'], ['391150'], 22.0448, 73.7573),
      t('Sankheda', 180, ['Sankheda Town', 'Bahadarpur', 'Bhatpur', 'Kosindra'], ['391145', '391125'], 22.1674, 73.5718),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Dahod',
    center: { lat: 22.8371, lng: 74.2535 },
    talukas: [
      t('Dahod', 87, ['Dahod City', 'Katwara', 'Bordi', 'Garbada Road'], ['389151'], 22.8371, 74.2535),
      t('Devgadh Baria', 86, ['Devgadh Baria Town', 'Piplod', 'Sagtala', 'Panchiyasal'], ['389380'], 22.7058, 73.9082),
      t('Limkheda', 152, ['Limkheda Town', 'Dudhiya', 'Randhikpur', 'Palli'], ['389140'], 22.8256, 73.9891),
      t('Jhalod', 150, ['Jhalod Town', 'Limdi', 'Chakaliya', 'Karamba'], ['389170', '389180'], 23.1039, 74.1558),
      t('Fatepura', 96, ['Fatepura Town', 'Sukhsar', 'Margala', 'Karodiya'], ['389172'], 23.2266, 74.0516),
      t('Garbada', 34, ['Garbada Town', 'Jesawada', 'Gangardi', 'Abhlod'], ['389155'], 22.6908, 74.3168),
      t('Dhanpur', 90, ['Dhanpur Town', 'Pipariya', 'Kanjeta', 'Bhanpur'], ['389382'], 22.6422, 74.1135),
      t('Sanjeli', 52, ['Sanjeli Town', 'Dhediya', 'Pichhoda'], ['389175'], 23.0252, 73.9631),
      t('Singvad', 64, ['Singvad Town', 'Randhikpur', 'Moti Bandibar'], ['389130'], 22.9271, 73.9412),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Dang',
    center: { lat: 20.7537, lng: 73.6881 },
    talukas: [
      t('Ahwa', 158, ['Ahwa Town', 'Saputara', 'Galkund', 'Chinchli'], ['394710', '394720'], 20.7537, 73.6881),
      t('Waghai', 87, ['Waghai Town', 'Gira Falls', 'Chikar', 'Zavda'], ['394730'], 20.7745, 73.4956),
      t('Subir', 66, ['Subir Town', 'Pipaldahad', 'Mahal', 'Singana'], ['394716'], 20.9102, 73.7574),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Devbhoomi Dwarka',
    center: { lat: 22.2442, lng: 68.9685 },
    talukas: [
      t('Khambhalia', 84, ['Khambhalia Town', 'Salaya', 'Vadinar', 'Bhatel'], ['361305', '361310'], 22.2039, 69.6542),
      t('Okhamandal (Dwarka)', 42, ['Dwarka City', 'Okha', 'Mithapur', 'Bet Dwarka'], ['361335', '361350', '361345'], 22.2442, 68.9685),
      t('Bhanvad', 81, ['Bhanvad Town', 'Verad', 'Pachhtar', 'Ghumli'], ['360510'], 21.9261, 69.7782),
      t('Kalyanpur', 69, ['Kalyanpur Town', 'Bhatia', 'Raval', 'Lamba'], ['361320', '361315'], 22.0242, 69.4167),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Gandhinagar',
    center: { lat: 23.2156, lng: 72.6369 },
    talukas: [
      t('Gandhinagar', 77, ['Sector 1-30', 'Kudasan', 'Sargasan', 'Adalaj', 'Pethapur', 'Chiloda'], ['382010', '382016', '382421'], 23.2156, 72.6369),
      t('Kalol', 68, ['Kalol Town', 'Chhatral', 'Saij', 'Santej', 'Pansar'], ['382721', '382729'], 23.2464, 72.4956),
      t('Dehgam', 96, ['Dehgam Town', 'Rakhiyal', 'Bahiyal', 'Nandol'], ['382305'], 23.1642, 72.8165),
      t('Mansa', 52, ['Mansa Town', 'Charada', 'Lodra', 'Mahudi'], ['382845', '382840'], 23.4316, 72.6584),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Gir Somnath',
    center: { lat: 20.906, lng: 70.3844 },
    talukas: [
      t('Patan-Veraval', 55, ['Veraval City', 'Somnath', 'Prabhas Patan', 'Adri'], ['362265', '362268'], 20.906, 70.3844),
      t('Kodinar', 64, ['Kodinar Town', 'Chhara', 'Velan', 'Harmadiya'], ['362720'], 20.7931, 70.7016),
      t('Una', 173, ['Una Town', 'Delwada', 'Nawabandar', 'Tulsishyam Road'], ['362560'], 20.8224, 71.0378),
      t('Talala', 70, ['Talala Gir', 'Sasan Gir', 'Chitravad', 'Bhalchel'], ['362150', '362135'], 21.0528, 70.5315),
      t('Sutrapada', 47, ['Sutrapada Town', 'Prachi', 'Dhamlej', 'Lodhwa'], ['362275'], 20.8442, 70.4831),
      t('Gir Gadhada', 62, ['Gir Gadhada Town', 'Janjariya', 'Dhokadva', 'Itvaya'], ['362530'], 20.9165, 70.9312),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Jamnagar',
    center: { lat: 22.4707, lng: 70.0577 },
    talukas: [
      t('Jamnagar', 102, ['Jamnagar City', 'Sikka', 'Bed', 'Dhichda', 'Chela'], ['361001', '361005', '361008', '361140'], 22.4707, 70.0577),
      t('Dhrol', 41, ['Dhrol Town', 'Bhuchar Mori', 'Latipur', 'Soyal'], ['361210'], 22.5673, 70.4184),
      t('Jodiya', 52, ['Jodiya Town', 'Balachadi', 'Hadiyana', 'Pithad'], ['361250'], 22.6948, 70.2995),
      t('Kalavad', 98, ['Kalavad Town', 'Nikava', 'Kharedi', 'Mota Vadala'], ['361160'], 22.2121, 70.3792),
      t('Lalpur', 73, ['Lalpur Town', 'Modpar', 'Pipartoda', 'Rasiya'], ['361170'], 22.1921, 69.9612),
      t('Jamjodhpur', 69, ['Jamjodhpur Town', 'Sheth Vadala', 'Gingni', 'Samana'], ['360530'], 21.9022, 70.0324),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Junagadh',
    center: { lat: 21.5222, lng: 70.4579 },
    talukas: [
      t('Junagadh', 68, ['Junagadh City', 'Zanzarda', 'Joshipura', 'Bilkha', 'Dolatpara'], ['362001', '362002', '362110'], 21.5222, 70.4579),
      t('Keshod', 54, ['Keshod Town', 'Ajab', 'Agatrai', 'Shergadh'], ['362220'], 21.3005, 70.2498),
      t('Mangrol', 64, ['Mangrol Town', 'Shil', 'Maktupur', 'Loej'], ['362225'], 21.1243, 70.1149),
      t('Manavadar', 56, ['Manavadar Town', 'Bantwa', 'Sardargadh', 'Koylana'], ['362630', '362620'], 21.4981, 70.1376),
      t('Vanthali', 47, ['Vanthali Town', 'Shapur', 'Koyli', 'Lushala'], ['362610'], 21.4728, 70.3324),
      t('Visavadar', 85, ['Visavadar Town', 'Sarsai', 'Jambuda', 'Chavand'], ['362130'], 21.3452, 70.7478),
      t('Mendarda', 46, ['Mendarda Town', 'Datrana', 'Khadia', 'Nani Khodiyar'], ['362260'], 21.3204, 70.4391),
      t('Malia Hatina', 64, ['Malia Hatina', 'Chorwad', 'Gadu', 'Bhanduri'], ['362245', '362250'], 21.1682, 70.2965),
      t('Bhesan', 44, ['Bhesan Town', 'Chhodvadi', 'Bamangadh', 'Ranpur'], ['362020'], 21.5476, 70.6974),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Kheda',
    center: { lat: 22.6916, lng: 72.8634 },
    talukas: [
      t('Nadiad', 60, ['Nadiad City', 'Uttarsanda', 'Pij', 'Chaklasi', 'Vadtal'], ['387001', '387002', '387370'], 22.6916, 72.8634),
      t('Kheda', 41, ['Kheda Town', 'Matar Road', 'Nayaka', 'Radhu'], ['387411'], 22.7525, 72.6854),
      t('Kapadvanj', 107, ['Kapadvanj Town', 'Antroli', 'Torna', 'Atarsumba'], ['387620'], 23.0218, 73.0715),
      t('Kathlal', 59, ['Kathlal Town', 'Lasundra', 'Porda', 'Fagvel'], ['387630'], 22.8856, 73.0124),
      t('Mahudha', 41, ['Mahudha Town', 'Alina', 'Dadusar', 'Chunel'], ['387335'], 22.8165, 72.9362),
      t('Matar', 56, ['Matar Town', 'Limbasi', 'Traj', 'Alindra'], ['387530', '387520'], 22.7077, 72.6584),
      t('Mehmedabad', 69, ['Mehmedabad Town', 'Khatraj', 'Sihunj', 'Varsola'], ['387130'], 22.8266, 72.7628),
      t('Thasra', 64, ['Thasra Town', 'Sevaliya', 'Sandasar', 'Pali'], ['388250'], 22.7966, 73.2082),
      t('Galteshwar', 38, ['Sevaliya', 'Sarnal', 'Menpura', 'Angadi'], ['388245'], 22.8235, 73.3364),
      t('Vaso', 26, ['Vaso Town', 'Pij', 'Palana', 'Maloni'], ['387380'], 22.6602, 72.7615),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Kutch',
    center: { lat: 23.242, lng: 69.6669 },
    talukas: [
      t('Bhuj', 155, ['Bhuj City', 'Madhapar', 'Mankuwa', 'Kukma', 'Mirzapar', 'Bhujodi'], ['370001', '370020', '370030'], 23.242, 69.6669),
      t('Gandhidham', 14, ['Gandhidham City', 'Adipur', 'Kandla', 'Galpadar', 'Meghpar'], ['370201', '370205', '370210'], 23.0753, 70.1337),
      t('Anjar', 69, ['Anjar Town', 'Ratnal', 'Varsamedi', 'Sinugra'], ['370110'], 23.1128, 70.0298),
      t('Mandvi', 95, ['Mandvi Town', 'Bidada', 'Maska', 'Gundiyali'], ['370465', '370435'], 22.8328, 69.3524),
      t('Mundra', 61, ['Mundra Town', 'Baroi', 'Bhadreshwar', 'Pragpar'], ['370421'], 22.8396, 69.7213),
      t('Bhachau', 71, ['Bhachau Town', 'Samakhiali', 'Adhoi', 'Chobari'], ['370140', '370150'], 23.2912, 70.3435),
      t('Rapar', 97, ['Rapar Town', 'Adesar', 'Gagodar', 'Chitrod'], ['370165', '370155'], 23.5718, 70.6424),
      t('Nakhatrana', 127, ['Nakhatrana Town', 'Nirona', 'Deshalpar', 'Ravapar'], ['370615'], 23.3471, 69.2611),
      t('Abdasa', 162, ['Naliya', 'Kothara', 'Jakhau', 'Tera'], ['370655', '370645'], 23.2612, 68.8266),
      t('Lakhpat', 96, ['Dayapar', 'Narayan Sarovar', 'Gaduli', 'Mata na Madh'], ['370630', '370625'], 23.6712, 68.7712),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Mahisagar',
    center: { lat: 23.1333, lng: 73.6119 },
    talukas: [
      t('Lunawada', 238, ['Lunawada Town', 'Vardhari', 'Kothamba', 'Malekpur'], ['389230'], 23.1333, 73.6119),
      t('Santrampur', 152, ['Santrampur Town', 'Gothib', 'Bhatpur', 'Mota Sarnaiya'], ['389260'], 23.1965, 73.8965),
      t('Balasinor', 94, ['Balasinor Town', 'Raiyoli', 'Virpur Road', 'Jetholi'], ['388255'], 22.9612, 73.3364),
      t('Kadana', 129, ['Diwada Colony', 'Kadana Dam', 'Dhadheli', 'Munpur'], ['389240'], 23.3065, 73.8295),
      t('Khanpur', 86, ['Bakor', 'Limbadiya', 'Nana Khanpur', 'Khadod'], ['389232'], 23.3212, 73.6584),
      t('Virpur', 54, ['Virpur Town', 'Kumbharwadi', 'Bhatpur', 'Baroda'], ['388260'], 23.1885, 73.4735),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Mehsana',
    center: { lat: 23.588, lng: 72.3693 },
    talukas: [
      t('Mehsana', 83, ['Mehsana City', 'Modhera Road', 'Langhnaj', 'Ambasan', 'Jotana Road'], ['384001', '384002', '384410'], 23.588, 72.3693),
      t('Visnagar', 60, ['Visnagar Town', 'Kansa', 'Valam', 'Bhandu', 'Umta'], ['384315'], 23.7027, 72.5515),
      t('Unjha', 32, ['Unjha Town', 'Aithor', 'Maktupur', 'Kamboi'], ['384170'], 23.8037, 72.3911),
      t('Kadi', 119, ['Kadi Town', 'Chhatral Road', 'Nandasan', 'Karannagar', 'Thol'], ['382715', '384440'], 23.2991, 72.3338),
      t('Vijapur', 64, ['Vijapur Town', 'Kukarwada', 'Ladol', 'Gavada'], ['382870', '382830'], 23.5624, 72.7524),
      t('Vadnagar', 44, ['Vadnagar Town', 'Kheralu Road', 'Sipor', 'Karbatiya'], ['384355'], 23.7844, 72.6348),
      t('Kheralu', 54, ['Kheralu Town', 'Sundhiya', 'Mandali', 'Varetha'], ['384325'], 23.8842, 72.6174),
      t('Becharaji', 50, ['Becharaji Town', 'Modhera', 'Mandal Road', 'Delmal'], ['384210', '384212'], 23.4956, 72.0365),
      t('Satlasana', 66, ['Satlasana Town', 'Sudasana', 'Taranga', 'Dharoi'], ['384330'], 24.0068, 72.7072),
      t('Jotana', 32, ['Jotana Town', 'Kasva', 'Santalpur Road', 'Mudarda'], ['384421'], 23.4742, 72.2268),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Morbi',
    center: { lat: 22.8173, lng: 70.8377 },
    talukas: [
      t('Morbi', 98, ['Morbi City', 'Trajpar', 'Ravapar', 'Lakhdhirpur', 'Jetpar'], ['363641', '363642'], 22.8173, 70.8377),
      t('Wankaner', 100, ['Wankaner Town', 'Tithva', 'Mesariya', 'Lunsar'], ['363621'], 22.6163, 70.9482),
      t('Halvad', 68, ['Halvad Town', 'Tikar', 'Charadva', 'Mayurnagar'], ['363330'], 23.0185, 71.1818),
      t('Tankara', 46, ['Tankara Town', 'Lajai', 'Mitana', 'Neknam'], ['363650'], 22.6556, 70.7458),
      t('Maliya Miyana', 47, ['Maliya Miyana', 'Khakhrechi', 'Vavaniya', 'Navlakhi'], ['363670', '363660'], 23.0956, 70.7512),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Narmada',
    center: { lat: 21.8691, lng: 73.5046 },
    talukas: [
      t('Nandod (Rajpipla)', 195, ['Rajpipla City', 'Poicha', 'Vadia', 'Garudeshwar Road'], ['393145'], 21.8691, 73.5046),
      t('Garudeshwar', 75, ['Garudeshwar', 'Kevadia (Ekta Nagar)', 'Gora', 'Boriya'], ['393151', '393155'], 21.8842, 73.6584),
      t('Dediapada', 173, ['Dediapada Town', 'Mosal', 'Kukarda', 'Mal Samot'], ['393040'], 21.6248, 73.5882),
      t('Sagbara', 96, ['Sagbara Town', 'Selamba', 'Javli', 'Pat'], ['393050'], 21.5472, 73.7975),
      t('Tilakwada', 99, ['Tilakwada Town', 'Devaliya', 'Utavali', 'Vasan'], ['391120'], 21.9502, 73.5974),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Navsari',
    center: { lat: 20.9467, lng: 72.952 },
    talukas: [
      t('Navsari', 65, ['Navsari City', 'Eru', 'Vijalpore', 'Kabilpore', 'Sisodra'], ['396445', '396450'], 20.9467, 72.952),
      t('Jalalpore', 45, ['Jalalpore', 'Maroli', 'Ubhrat', 'Dandi'], ['396421', '396436'], 20.9498, 72.8992),
      t('Gandevi', 56, ['Gandevi Town', 'Bilimora', 'Amalsad', 'Devsar'], ['396360', '396321'], 20.8165, 72.9901),
      t('Chikhli', 68, ['Chikhli Town', 'Rankuva', 'Fadvel', 'Khergam Road'], ['396521'], 20.7574, 73.0631),
      t('Vansda', 95, ['Vansda Town', 'Unai', 'Rani Faliya', 'Doldha'], ['396580', '396590'], 20.7571, 73.3622),
      t('Khergam', 23, ['Khergam Town', 'Naranpore', 'Chimanpada', 'Bahej'], ['396040'], 20.6258, 73.0992),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Panchmahal',
    center: { lat: 22.7755, lng: 73.6149 },
    talukas: [
      t('Godhra', 112, ['Godhra City', 'Vavadi Bujarg', 'Timba Road', 'Tuwa'], ['389001'], 22.7755, 73.6149),
      t('Halol', 118, ['Halol Town', 'Pavagadh', 'Baska', 'Kanjari', 'Jambughoda Road'], ['389350', '389360'], 22.5042, 73.4718),
      t('Kalol', 67, ['Kalol Town', 'Derol', 'Vejalpur', 'Delol'], ['389330', '389340'], 22.6075, 73.4576),
      t('Shahera', 89, ['Shahera Town', 'Nandarva', 'Chhariya', 'Morva'], ['389210'], 22.9482, 73.6356),
      t('Ghoghamba', 94, ['Ghoghamba Town', 'Simliya', 'Dudhapur', 'Bhanpura'], ['389365'], 22.5964, 73.6584),
      t('Jambughoda', 55, ['Jambughoda Town', 'Shivrajpur', 'Narukot', 'Khodaniya'], ['389390'], 22.3688, 73.7336),
      t('Morwa Hadaf', 53, ['Morva Hadaf', 'Santroad', 'Suliyat', 'Mora'], ['389115'], 22.8781, 73.8412),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Patan',
    center: { lat: 23.8493, lng: 72.1266 },
    talukas: [
      t('Patan', 135, ['Patan City', 'Balisana', 'Matarvadi', 'Kimbuva'], ['384265'], 23.8493, 72.1266),
      t('Sidhpur', 56, ['Sidhpur Town', 'Kakoshi', 'Dethali', 'Kanesara'], ['384151'], 23.9165, 72.3682),
      t('Chanasma', 59, ['Chanasma Town', 'Dhinoj', 'Lanva', 'Kamboi'], ['384220', '384225'], 23.7204, 72.1211),
      t('Harij', 40, ['Harij Town', 'Roda', 'Dunar', 'Jaska'], ['384240'], 23.6948, 71.9032),
      t('Radhanpur', 55, ['Radhanpur Town', 'Moti Pipli', 'Sardarpura', 'Santalpur Road'], ['385340'], 23.8312, 71.6022),
      t('Sami', 75, ['Sami Town', 'Lolada', 'Vaghel', 'Kukrana'], ['384245'], 23.6938, 71.7512),
      t('Santalpur', 73, ['Santalpur Town', 'Varahi', 'Piprala', 'Bakra'], ['385350'], 23.7582, 71.1846),
      t('Shankheshwar', 28, ['Shankheshwar Town', 'Panchasar', 'Bolera', 'Kunvarad'], ['384246'], 23.5122, 71.7871),
      t('Saraswati', 68, ['Vagdod', 'Bhutiya Vasna', 'Kansa', 'Aghar'], ['384265'], 23.9022, 72.1725),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Porbandar',
    center: { lat: 21.6417, lng: 69.6293 },
    talukas: [
      t('Porbandar', 76, ['Porbandar City', 'Chhaya', 'Adityana', 'Madhavpur', 'Bhetakadi'], ['360575', '360576', '360578'], 21.6417, 69.6293),
      t('Ranavav', 34, ['Ranavav Town', 'Bileshwar', 'Jambu', 'Aditpara'], ['360550', '360560'], 21.6765, 69.7544),
      t('Kutiyana', 46, ['Kutiyana Town', 'Mahiyari', 'Devda', 'Paswali'], ['362650'], 21.6285, 69.9812),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Rajkot',
    center: { lat: 22.3039, lng: 70.8022 },
    talukas: [
      t('Rajkot', 94, ['Rajkot City', 'Mavdi', 'Kuvadva', 'Metoda', 'Shapar Veraval', 'Kalawad Road'], ['360001', '360004', '360005', '360024'], 22.3039, 70.8022),
      t('Gondal', 80, ['Gondal City', 'Biliyala', 'Sultanpur', 'Vasavad', 'Vinzivad'], ['360311'], 21.9612, 70.7939),
      t('Jetpur', 48, ['Jetpur City', 'Navagadh', 'Virpur', 'Jetalsar'], ['360370', '360360'], 21.7542, 70.6231),
      t('Dhoraji', 30, ['Dhoraji Town', 'Supedi', 'Bhukhi', 'Jamnavad'], ['360410'], 21.7346, 70.4488),
      t('Upleta', 48, ['Upleta Town', 'Bhayavadar', 'Kolki', 'Paneli Moti'], ['360490', '360450'], 21.7396, 70.2804),
      t('Jasdan', 102, ['Jasdan Town', 'Atkot', 'Bhadla', 'Sanathali'], ['360050', '360040'], 22.0352, 71.2039),
      t('Vinchhiya', 52, ['Vinchhiya Town', 'Modhuka', 'Gundala', 'Amrapur'], ['360055'], 22.2124, 71.3742),
      t('Lodhika', 38, ['Lodhika Town', 'Metoda GIDC', 'Khirasara', 'Pardi'], ['360035', '360021'], 22.1422, 70.6318),
      t('Kotda Sangani', 42, ['Kotda Sangani', 'Shapar', 'Veraval', 'Ardoi'], ['360030', '360024'], 22.0942, 70.8315),
      t('Paddhari', 60, ['Paddhari Town', 'Targhadi', 'Nyara', 'Moviya'], ['360110'], 22.4352, 70.6012),
      t('Jamkandorna', 47, ['Jamkandorna Town', 'Dudhiwada', 'Chitravad', 'Raydi'], ['360405'], 21.8942, 70.4718),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Sabarkantha',
    center: { lat: 23.5988, lng: 72.9631 },
    talukas: [
      t('Himatnagar', 136, ['Himatnagar City', 'Motipura', 'Hadiyol', 'Gadhoda', 'Gambhoi'], ['383001', '383030'], 23.5988, 72.9631),
      t('Idar', 136, ['Idar Town', 'Jadar', 'Badoli', 'Sapawada'], ['383430', '383110'], 23.8358, 73.0012),
      t('Prantij', 62, ['Prantij Town', 'Salal', 'Sonasan', 'Moyad'], ['383205'], 23.4352, 72.8524),
      t('Talod', 66, ['Talod Town', 'Harsol', 'Umedgadh', 'Aniyod'], ['383215'], 23.3542, 72.9482),
      t('Khedbrahma', 120, ['Khedbrahma Town', 'Lambadiya', 'Matoda', 'Derol'], ['383255'], 24.0272, 73.0468),
      t('Vijaynagar', 85, ['Vijaynagar Town', 'Polo Forest', 'Chithoda', 'Abhapur'], ['383460'], 24.0112, 73.3474),
      t('Vadali', 57, ['Vadali Town', 'Vasan', 'Dobhada', 'Kadiyadra'], ['383235'], 23.9412, 73.0352),
      t('Poshina', 68, ['Poshina Town', 'Koteshwar', 'Chhatrang', 'Delwada'], ['383422'], 24.3652, 73.0315),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Surat',
    center: { lat: 21.1702, lng: 72.8311 },
    talukas: [
      t('Surat City', 38, ['Adajan', 'Vesu', 'Varachha', 'Katargam', 'Udhna', 'Piplod', 'Athwa', 'Dindoli'], ['395001', '395003', '395006', '395007', '395009', '394210'], 21.1702, 72.8311),
      t('Chorasi', 64, ['Hazira', 'Sachin', 'Bhestan', 'Icchapore', 'Kavas'], ['394230', '394510', '394270'], 21.1142, 72.7315),
      t('Olpad', 105, ['Olpad Town', 'Sayan', 'Kim', 'Karanj', 'Masma'], ['394540', '394130'], 21.3352, 72.7524),
      t('Kamrej', 70, ['Kamrej Town', 'Kathor', 'Vav', 'Kholvad', 'Laskana'], ['394185', '394150'], 21.2685, 72.9521),
      t('Bardoli', 84, ['Bardoli Town', 'Kadod', 'Sarbhon', 'Madhi'], ['394601', '394335'], 21.1245, 73.1128),
      t('Mandvi', 142, ['Mandvi Town', 'Zankhvav', 'Areth', 'Tadkeshwar'], ['394160', '394440'], 21.2512, 73.3065),
      t('Mangrol', 92, ['Kosamba', 'Velachha', 'Zankhvav Road', 'Mota Borsara'], ['394120', '394410'], 21.4412, 73.1285),
      t('Mahuva', 69, ['Mahuva Town', 'Karcheliya', 'Anaval', 'Vankal'], ['394250'], 21.0221, 73.1512),
      t('Palsana', 49, ['Palsana Town', 'Kadodara', 'Chalthan', 'Bagumara'], ['394315', '394327'], 21.0885, 72.9935),
      t('Umarpada', 63, ['Umarpada Town', 'Vadi', 'Chavda', 'Kevdi'], ['394445'], 21.4452, 73.5042),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Surendranagar',
    center: { lat: 22.7284, lng: 71.6371 },
    talukas: [
      t('Wadhwan', 47, ['Surendranagar City', 'Wadhwan', 'Joravarnagar', 'Ratanpar', 'Dudhrej'], ['363001', '363002', '363030'], 22.7284, 71.6371),
      t('Dhrangadhra', 64, ['Dhrangadhra City', 'Kuda', 'Jiva', 'Sultanpur'], ['363310'], 22.9912, 71.4665),
      t('Limbdi', 59, ['Limbdi Town', 'Pansina', 'Shiyani', 'Bhalgamda'], ['363421'], 22.5665, 71.8058),
      t('Chotila', 80, ['Chotila Town', 'Bamanbore', 'Anandpur', 'Piyava'], ['363520'], 22.4242, 71.1952),
      t('Dasada (Patdi)', 87, ['Patdi', 'Dasada', 'Bajana', 'Zinzuvada'], ['382765', '382750'], 23.1752, 71.8024),
      t('Lakhtar', 43, ['Lakhtar Town', 'Vana', 'Talsana', 'Kadu'], ['382775'], 22.8524, 71.7871),
      t('Muli', 58, ['Muli Town', 'Sara', 'Shekhpar', 'Dholiya'], ['363510'], 22.6342, 71.4518),
      t('Sayla', 74, ['Sayla Town', 'Sudamda', 'Doliya', 'Noli'], ['363430'], 22.5442, 71.4712),
      t('Chuda', 39, ['Chuda Town', 'Chachka', 'Kanthariya', 'Mojidad'], ['363410'], 22.4822, 71.6815),
      t('Thangadh', 29, ['Thangadh Town', 'Vijaliya', 'Abhepar', 'Morthala'], ['363530'], 22.5871, 71.2022),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Tapi',
    center: { lat: 21.1142, lng: 73.3948 },
    talukas: [
      t('Vyara', 148, ['Vyara City', 'Dolvan Road', 'Kapura', 'Kanja'], ['394650'], 21.1142, 73.3948),
      t('Songadh', 173, ['Songadh Town', 'Ukai', 'Fort Songadh', 'Doswada'], ['394670', '394680'], 21.1682, 73.5624),
      t('Valod', 40, ['Valod Town', 'Buhari', 'Algat', 'Kalamkui'], ['394640'], 21.0442, 73.2682),
      t('Uchchhal', 70, ['Uchchhal Town', 'Karod', 'Nanchhal', 'Bhil Bhavli'], ['394375'], 21.1582, 73.7652),
      t('Nizar', 50, ['Nizar Town', 'Veldha', 'Kukarmunda Road', 'Bordi'], ['394370'], 21.4765, 74.1885),
      t('Dolvan', 44, ['Dolvan Town', 'Panchol', 'Padvani', 'Bheskatri'], ['394635'], 20.9285, 73.3562),
      t('Kukarmunda', 36, ['Kukarmunda Town', 'Fulwadi', 'Modala', 'Pisawar'], ['394380'], 21.5152, 74.1422),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Vadodara',
    center: { lat: 22.3072, lng: 73.1812 },
    talukas: [
      t('Vadodara', 95, ['Alkapuri', 'Manjalpur', 'Karelibaug', 'Gotri', 'Waghodia Road', 'Makarpura', 'Chhani'], ['390001', '390007', '390011', '390018', '390021'], 22.3072, 73.1812),
      t('Savli', 137, ['Savli Town', 'Manjusar', 'Desar Road', 'Tundav', 'Vankaner'], ['391770', '391775'], 22.5624, 73.2185),
      t('Padra', 82, ['Padra Town', 'Dabhasa', 'Karakhadi', 'Mobha'], ['391440'], 22.2412, 73.0815),
      t('Karjan', 93, ['Karjan Town', 'Miyagam', 'Kandari', 'Handod'], ['391240'], 22.0542, 73.1242),
      t('Dabhoi', 118, ['Dabhoi Town', 'Chandod', 'Kundhela', 'Kayavarohan'], ['391110', '391105'], 22.1265, 73.4122),
      t('Waghodia', 95, ['Waghodia Town', 'Jarod', 'Goraj', 'Asoj'], ['391760', '391510'], 22.2995, 73.3974),
      t('Sinor', 41, ['Sinor Town', 'Malsar', 'Sadhli', 'Barkal'], ['391115'], 21.9112, 73.3412),
      t('Desar', 46, ['Desar Town', 'Vejpur', 'Vaktapura', 'Sandhasal'], ['391774'], 22.6682, 73.3215),
    ],
  },
  {
    state: 'Gujarat',
    district: 'Valsad',
    center: { lat: 20.5992, lng: 72.9342 },
    talukas: [
      t('Valsad', 89, ['Valsad City', 'Tithal', 'Atul', 'Dungri', 'Abrama'], ['396001', '396020', '396375'], 20.5992, 72.9342),
      t('Vapi', 28, ['Vapi City', 'GIDC Vapi', 'Chala', 'Dungra', 'Chanod'], ['396191', '396195'], 20.3893, 72.9106),
      t('Pardi', 55, ['Pardi Town', 'Udvada', 'Killa Pardi', 'Sukhala'], ['396125', '396185'], 20.5152, 72.9482),
      t('Umbergaon', 50, ['Umbergaon Town', 'Sanjan', 'Bhilad', 'Nargol', 'Sarigam'], ['396170', '396150', '396105'], 20.1942, 72.7524),
      t('Dharampur', 107, ['Dharampur Town', 'Wilson Hills', 'Tiskari', 'Bopi'], ['396050'], 20.5342, 73.1752),
      t('Kaprada', 129, ['Kaprada Town', 'Nana Pondha', 'Mota Pondha', 'Sutharpada'], ['396065', '396126'], 20.3412, 73.1952),
    ],
  },
];

// Additional key Taluka/Tehsil/Town/Pincode references across other Indian States
export const OTHER_STATES_HIERARCHY: DistrictHierarchyReference[] = [
  {
    state: 'Maharashtra',
    district: 'Mumbai City',
    center: { lat: 18.9388, lng: 72.8354 },
    talukas: [
      t('South Mumbai (Fort / Colaba)', 12, ['Colaba', 'Fort', 'Marine Lines', 'Churchgate'], ['400001', '400005', '400020']),
      t('Central Mumbai (Dadar / Parel)', 16, ['Dadar', 'Parel', 'Lower Parel', 'Byculla', 'Matunga'], ['400012', '400013', '400014', '400019']),
    ],
  },
  {
    state: 'Maharashtra',
    district: 'Mumbai Suburban',
    center: { lat: 19.1136, lng: 72.8697 },
    talukas: [
      t('Andheri', 24, ['Andheri West', 'Andheri East', 'Bandra', 'Juhu', 'Vile Parle'], ['400050', '400053', '400058', '400069']),
      t('Borivali', 22, ['Borivali', 'Kandivali', 'Malad', 'Dahisar', 'Goregaon'], ['400064', '400067', '400092', '400101']),
      t('Kurla', 20, ['Kurla', 'Chembur', 'Ghatkopar', 'Mulund', 'Powai'], ['400070', '400071', '400076', '400080']),
    ],
  },
  {
    state: 'Maharashtra',
    district: 'Pune',
    center: { lat: 18.5204, lng: 73.8567 },
    talukas: [
      t('Pune City', 28, ['Shivajinagar', 'Kothrud', 'Hadapsar', 'Viman Nagar', 'Aundh'], ['411001', '411004', '411028', '411038']),
      t('Haveli', 124, ['Pimpri-Chinchwad', 'Wakad', 'Hinjewadi', 'Wagholi', 'Chakan Road'], ['411017', '411057', '412207']),
      t('Baramati', 116, ['Baramati Town', 'Malegaon', 'Supa', 'Morgaon'], ['413102', '413115']),
    ],
  },
  {
    state: 'Rajasthan',
    district: 'Jaipur',
    center: { lat: 26.9124, lng: 75.7873 },
    talukas: [
      t('Jaipur', 45, ['MI Road', 'Vaishali Nagar', 'Malviya Nagar', 'Mansarovar', 'Jhotwara'], ['302001', '302017', '302020', '302021']),
      t('Sanganer', 142, ['Sanganer', 'Sitapura', 'Pratap Nagar', 'Muhana'], ['302022', '302033']),
      t('Amber', 118, ['Amber', 'Kukas', 'Achrol', 'Jal Mahal'], ['302028', '302002']),
    ],
  },
  {
    state: 'Rajasthan',
    district: 'Udaipur',
    center: { lat: 24.5854, lng: 73.7125 },
    talukas: [
      t('Girwa (Udaipur)', 160, ['Udaipur City', 'Hiran Magri', 'Bhuwana', 'Debari'], ['313001', '313002', '313024']),
      t('Kherwara', 180, ['Kherwara', 'Rishabhdeo', 'Bawalwara'], ['313803', '313802']),
    ],
  },
  {
    state: 'Madhya Pradesh',
    district: 'Indore',
    center: { lat: 22.7196, lng: 75.8577 },
    talukas: [
      t('Indore', 92, ['Vijay Nagar', 'Rajwada', 'Palasia', 'Rau', 'Bhawarkua'], ['452001', '452010', '453331']),
      t('Mhow (Dr. Ambedkar Nagar)', 170, ['Mhow', 'Pithampur Road', 'Simrol', 'Manpur'], ['453441', '453446']),
    ],
  },
  {
    state: 'Delhi',
    district: 'New Delhi',
    center: { lat: 28.6139, lng: 77.209 },
    talukas: [
      t('Chanakyapuri', 12, ['Chanakyapuri', 'Sarojini Nagar', 'RK Puram', 'Moti Bagh'], ['110021', '110023', '110022']),
      t('Parliament Street / Connaught Place', 10, ['Connaught Place', 'Janpath', 'Barakhamba', 'Mandi House'], ['110001']),
    ],
  },
  {
    state: 'Karnataka',
    district: 'Bengaluru Urban',
    center: { lat: 12.9716, lng: 77.5946 },
    talukas: [
      t('Bengaluru North', 88, ['Yelahanka', 'Malleshwaram', 'Hebbal', 'Peenya'], ['560003', '560024', '560064']),
      t('Bengaluru South', 96, ['Jayanagar', 'Koramangala', 'JP Nagar', 'BTM Layout'], ['560011', '560034', '560076', '560078']),
      t('Bengaluru East', 74, ['Whitefield', 'Indiranagar', 'KR Puram', 'Marathahalli'], ['560037', '560038', '560066']),
    ],
  },
  {
    state: 'Tamil Nadu',
    district: 'Chennai',
    center: { lat: 13.0827, lng: 80.2707 },
    talukas: [
      t('Mylapore / Central Chennai', 18, ['T. Nagar', 'Mylapore', 'Adyar', 'Nungambakkam'], ['600004', '600017', '600020', '600034']),
      t('Ambattur / Anna Nagar', 22, ['Anna Nagar', 'Ambattur', 'Velachery', 'Guindy'], ['600032', '600040', '600042', '600053']),
    ],
  },
  {
    state: 'Uttar Pradesh',
    district: 'Lucknow',
    center: { lat: 26.8467, lng: 80.9462 },
    talukas: [
      t('Lucknow Sadar', 165, ['Hazratganj', 'Gomti Nagar', 'Alambagh', 'Indira Nagar'], ['226001', '226005', '226010', '226016']),
      t('Mohanlalganj', 220, ['Mohanlalganj', 'Gosainganj', 'Nagram'], ['226301', '226501']),
    ],
  },
];

export const ALL_DISTRICT_HIERARCHIES: DistrictHierarchyReference[] = [
  ...GUJARAT_DISTRICTS_HIERARCHY,
  ...OTHER_STATES_HIERARCHY,
];

export function getDistrictHierarchy(state: string, district: string): DistrictHierarchyReference | undefined {
  const sLower = state.trim().toLowerCase();
  const dLower = district.trim().toLowerCase();
  return ALL_DISTRICT_HIERARCHIES.find(
    (item) => item.state.toLowerCase() === sLower && item.district.toLowerCase() === dLower
  );
}

export function getDistrictCenter(state: string, district: string): { lat: number; lng: number } {
  const found = getDistrictHierarchy(state, district);
  if (found) return found.center;
  return getStateCenter(state);
}

export function getTalukasForDistrict(state: string, district: string): TalukaReference[] {
  const found = getDistrictHierarchy(state, district);
  if (found) return found.talukas;
  // Provide clean default Headquarters Taluka entry if detailed census table isn't listed for a remote district
  const stCenter = getStateCenter(state);
  return [
    {
      taluka: `${district} (Main / HQ Taluka)`,
      villageCount: 0,
      villages: [district],
      pincodes: [],
      center: stCenter,
    },
  ];
}

export function getStateGeoSummary(stateName: string): {
  districtCount: number;
  talukaCount: number;
  villageCount: number;
  pincodes: string[];
} {
  const st = INDIA_STATES_AND_DISTRICTS.find(
    (s) => s.state.toLowerCase() === stateName.trim().toLowerCase()
  );
  const districtCount = st ? st.districts.length : 0;
  const matchedDistricts = ALL_DISTRICT_HIERARCHIES.filter(
    (d) => d.state.toLowerCase() === stateName.trim().toLowerCase()
  );

  let talukaCount = 0;
  let villageCount = 0;
  const pinSet = new Set<string>();

  for (const dist of matchedDistricts) {
    talukaCount += dist.talukas.length;
    for (const tal of dist.talukas) {
      villageCount += tal.villageCount;
      for (const p of tal.pincodes) pinSet.add(p);
    }
  }

  return {
    districtCount,
    talukaCount,
    villageCount,
    pincodes: Array.from(pinSet).sort(),
  };
}
