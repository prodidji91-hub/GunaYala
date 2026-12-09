import React, { useState } from 'react';
import { Language, ExperienceCategory } from '../../types';
import { Navbar } from '../Navbar';
import { Footer } from '../Footer';
import {
  Compass,
  Clock,
  MapPin,
  CheckCircle2,
  AlertCircle,
  Shield,
  Anchor,
  Sun,
  Moon,
  Waves,
  ChevronDown,
  ArrowRight,
  ArrowLeft,
  Calendar,
  Sparkles,
  Users,
  CreditCard,
  FileText,
  Check
} from 'lucide-react';
import {
  getPackagesByParentCategory,
  getPackageUrl,
  PackageRouteEntry,
  SITE_ORIGIN,
} from '../../data/packageRoutes';
import { SharePackageButton } from '../SharePackageButton';
import { SailingPackageCard } from '../SailingPackageCard';
import { isSailingVesselPackage } from '../ExperienceCategoryPortal';
import {
  AuthoritativeTravelConfigState,
  useAuthoritativeTravelConfig,
} from '../../hooks/useAuthoritativeTravelConfig';
import { getDayTourPublicRateDisplay } from '../../services/seasonalPricingService';

export type LandingExperienceType = 'day-trips' | 'overnight-stays' | 'sailing';

interface LandingExperiencePageProps {
  experienceType: LandingExperienceType;
  currentLang: Language;
  onLanguageChange: (lang: Language) => void;
  onBackToHome: () => void;
  onNavigateToUrl?: (url: string) => void;
  onOpenPackage?: (pkg: PackageRouteEntry) => void;
  onOpenBooking: (
    category: ExperienceCategory,
    dayTourPackageId?: 'day-tour-panama-city' | 'day-tour-port',
    overnightIslandId?: string
  ) => void;
  travelConfigOverride?: Partial<AuthoritativeTravelConfigState>;
}

export const LandingExperiencePage: React.FC<LandingExperiencePageProps> = ({
  experienceType,
  currentLang,
  onLanguageChange,
  onBackToHome,
  onNavigateToUrl,
  onOpenPackage,
  onOpenBooking,
  travelConfigOverride,
}) => {
  const isEs = currentLang === 'es';
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [activeGuideTab, setActiveGuideTab] = useState<'highlights' | 'itinerary' | 'inclusions' | 'faq'>('highlights');
  const travelConfig = useAuthoritativeTravelConfig({
    loadPricing: experienceType === 'day-trips',
    loadBookingRules: false,
    stateOverride: travelConfigOverride,
  });
  const dayTourRatesDisplay = getDayTourPublicRateDisplay({
    lang: currentLang,
    persistentPricingEnabled: travelConfig.persistentPricingEnabled,
    isLoadingPricing: travelConfig.isLoadingPricing,
    pricingUnavailable: travelConfig.pricingUnavailable || travelConfig.pricingMismatch,
    pricingConfig: travelConfig.pricingConfig,
  });

  const toggleFaq = (index: number) => {
    setOpenFaqIndex(openFaqIndex === index ? null : index);
  };

  // -------------------------------------------------------------
  // Content Definitions (Source of Truth from Guna Yala Panama Travel)
  // -------------------------------------------------------------
  const content = {
    'day-trips': {
      h1: isEs
        ? 'Pasadías en San Blas'
        : 'San Blas Day Tours',
      tagline: isEs
        ? 'Descubre islas turquesas, arrecifes de coral y la Piscina Natural en un solo día inolvidable.'
        : 'Discover turquoise islands, coral reefs, and the Natural Pool in a single unforgettable day.',
      category: 'day-trip' as ExperienceCategory,
      ctaText: isEs ? 'Reservar Pasadía en San Blas' : 'Book San Blas Day Trip',
      breadcrumbs: isEs ? 'Pasadías en San Blas' : 'San Blas Day Tours',
      highlights: isEs
        ? [
            {
              title: 'Visita a Dos Islas Tropicales',
              desc: 'Descubra dos hermosas islas tropicales de arena blanca y aguas cristalinas caribeñas en el archipiélago de Guna Yala.',
            },
            {
              title: 'Piscina Natural Famosa',
              desc: 'Nade y camine con el agua a la cintura en las aguas turquesas del famoso banco de arena de la Piscina Natural.',
            },
            {
              title: 'Almuerzo Típico Isleño',
              desc: 'Disfrute de un almuerzo típico de la isla con una bebida incluida (soda, agua o cerveza durante la comida).',
            },
            {
              title: 'Transporte 4x4 y Lancha Compartida',
              desc: 'Transporte compartido ida y vuelta en 4x4 desde Ciudad de Panamá y excursión compartida en lancha entre islas.',
            },
          ]
        : [
            {
              title: 'Two Tropical Islands',
              desc: 'Discover two beautiful tropical islands with white sand beaches and crystal-clear Caribbean waters in Guna Yala.',
            },
            {
              title: 'Famous Natural Pool Sandbank',
              desc: 'Wade and swim in the shallow, turquoise waters of the famous Natural Pool sandbank.',
            },
            {
              title: 'Typical Island Lunch',
              desc: 'Enjoy a typical island lunch with one drink included (soda, water or beer during the meal).',
            },
            {
              title: 'Roundtrip 4x4 & Boat Logistics',
              desc: 'Shared round-trip 4x4 ground transportation from Panama City and shared island-hopping boat tour.',
            },
          ],
      itinerary: isEs
        ? [
            { time: '5:00 AM', title: 'Salida desde Ciudad de Panamá', desc: 'Estar listo en su hotel, Airbnb o residencia a las 5:00 AM (la hora exacta de recogida se confirma el día anterior).' },
            { time: 'Mañana', title: 'Llegada a Puerto Cartí y Abordaje', desc: 'Llegada a Puerto Cartí, registro en puesto de control comarcal con pasaporte físico original y abordaje en la lancha para iniciar la excursión.' },
            { time: 'Durante el Día', title: 'Islas de San Blas, Almuerzo Típico y Piscina Natural', desc: 'Visita a dos islas tropicales, baño en la famosa Piscina Natural, almuerzo típico de la isla con bebida, equipo de snorkel y guía local guna.' },
            { time: '3:00 PM – 3:30 PM', title: 'Regreso en Lancha a Puerto Cartí', desc: 'La lancha regresa a Puerto Cartí aproximadamente a las 3:00–3:30 PM para conectar con el transporte 4x4 de retorno.' },
            { time: '7:00 PM – 8:00 PM', title: 'Llegada Estimada a Ciudad de Panamá', desc: 'Llegada estimada a su alojamiento en Ciudad de Panamá entre las 7:00 PM y las 8:00 PM.' },
          ]
        : [
            { time: '5:00 AM', title: 'Departure from Panama City', desc: 'Be ready at your hotel, Airbnb or residence at 5:00 AM (exact pickup time confirmed the day before the tour).' },
            { time: 'Morning', title: 'Arrival at Cartí Port & Boat Boarding', desc: 'Arrival at Cartí Port, checkpoint check-in with original physical passport, and boat boarding to begin the shared tour.' },
            { time: 'During the Day', title: 'Island Hopping, Typical Lunch & Natural Pool', desc: 'Explore two tropical islands, swim at the famous Natural Pool, enjoy a typical island lunch with one drink included, snorkel equipment, and local Guna guide.' },
            { time: '3:00 PM – 3:30 PM', title: 'Boat Return to Cartí Port', desc: 'Boat returns to Cartí Port at approximately 3:00–3:30 PM to connect to return 4x4 transport.' },
            { time: '7:00 PM – 8:00 PM', title: 'Expected Arrival in Panama City', desc: 'Expected arrival at your accommodation in Panama City is between 7:00 PM and 8:00 PM.' },
          ],
      included: isEs
        ? [
            'Transporte terrestre compartido en 4x4 ida y vuelta entre Ciudad de Panamá y el puerto de Guna Yala',
            'Recogida en su hotel, Airbnb o residencia dentro de Ciudad de Panamá',
            'Retorno a su alojamiento en Ciudad de Panamá',
            'Excursión compartida en lancha entre las islas',
            'Visita a dos islas',
            'Visita a la Piscina Natural',
            'Almuerzo típico de la isla',
            'Una bebida: soda, agua o cerveza durante la comida',
            'Equipo de snorkel',
            'Impuestos de playa para todas las islas visitadas',
            'Guía local guna',
          ]
        : [
            'Shared round-trip transportation by 4x4 between Panama City and Guna Yala Port',
            'Pickup at your hotel, Airbnb or residence within Panama City',
            'Drop-off at your accommodation in Panama City',
            'Shared island-hopping boat tour',
            'Visit to two islands',
            'Visit to the Natural Pool',
            'Typical island lunch',
            'One drink: soda, water or beer during the meal',
            'Snorkeling equipment',
            'Beach taxes for all visited islands',
            'Local Guna guide',
          ],
      excluded: isEs
        ? [
            'Impuesto de entrada a Guna Yala en efectivo en el puesto de control (incluye la tasa portuaria para tours con transporte compartido): USD 22 extranjeros de 10+ años / USD 7 ciudadanos y residentes legales panameños de 10+ años / menores de 10 años gratis',
            'Gastos personales y compras de artesanías locales (molas)',
          ]
        : [
            'Guna Yala visitor entrance fee payable in cash at checkpoint (inclusive of applicable port fee for shared transportation tours): USD 22 foreign visitors age 10+ / USD 7 Panamanian citizens and legal residents age 10+ / children under 10 free',
            'Personal expenses and handcrafted Guna molas',
          ],
      faqs: isEs
        ? [
            {
              q: '¿Es realmente posible conocer San Blas en un solo día desde Ciudad de Panamá?',
              a: 'Sí, totalmente. Al salir entre 5:00 AM y 5:30 AM en vehículo 4x4, se llega a Puerto Cartí a las 8:30 AM. Esto permite disfrutar de más de 6 horas completas de sol, navegación entre islas y snorkel antes de emprender el regreso a media tarde.',
            },
            {
              q: '¿Qué documentos son obligatorios para viajar?',
              a: 'Es estrictamente obligatorio llevar el pasaporte físico original vigente (o cédula nacional para panameños). Las autoridades tradicionales de la Comarca rechazan categóricamente copias digitales o fotografías en el teléfono.',
            },
            {
              q: '¿Qué sucede si hay mal tiempo o restricciones de navegación?',
              a: 'Operamos en estricto cumplimiento de las directrices de SINAPROC y la Capitanía de Puerto. En caso de cierre oficial de puerto por oleaje o mal tiempo, se ofrece reprogramación sin penalización o reembolso íntegro de la excursión.',
            },
            {
              q: '¿Cuánto dinero en efectivo debo llevar?',
              a: 'En toda la comarca Guna Yala no existen cajeros automáticos ni terminales de tarjetas. Lleve efectivo en billetes pequeños (USD $1, $5, $10, $20) para la tarifa de entrada comarcal (USD 22 extranjeros de 10+ años / USD 7 ciudadanos y residentes legales panameños de 10+ años / menores de 10 años gratis; incluye la tasa portuaria para tours con transporte compartido) y bebidas o artesanías.',
            },
          ]
        : [
            {
              q: 'Is a day trip from Panama City enough time to enjoy San Blas?',
              a: 'Yes, absolutely. Departing between 5:00 AM and 5:30 AM by 4x4 puts you at Cartí Port by 8:30 AM. This gives you over 6 full hours on the islands, swimming, snorkeling, and relaxing on coral beaches before heading back in the afternoon.',
            },
            {
              q: 'What travel documents are required at the checkpoint?',
              a: 'An original physical passport with at least 6 months validity (or Panamanian cédula) is mandatory. Border authorities strictly reject photocopies or photos on smartphones.',
            },
            {
              q: 'What happens in case of rough weather or marine advisories?',
              a: 'We operate in strict coordination with SINAPROC and maritime port authorities. If an official port closure occurs due to high swells, free rescheduling or a complete refund is provided.',
            },
            {
              q: 'How much cash should I bring on a day trip?',
              a: 'There are zero ATMs or card terminals in Guna Yala. Bring small US Dollar bills ($1, $5, $10, $20) to cover the checkpoint entrance fee (USD 22 foreign visitors age 10+ / USD 7 Panamanian citizens and legal residents age 10+ / children under 10 free; inclusive of applicable port fee for shared transportation tours) and any cold drinks or molas.',
            },
          ],
    },

    'overnight-stays': {
      h1: isEs
        ? 'Estadías en Islas San Blas'
        : 'San Blas Overnight Stays',
      tagline: isEs
        ? 'Duerma frente al mar Caribe en cabañas tradicionales bajo las estrellas.'
        : 'Sleep steps from the Caribbean surf in authentic cabanas beneath Caribbean stars.',
      category: 'overnight' as ExperienceCategory,
      ctaText: isEs ? 'Consultar Estadía en Cabaña' : 'Check Cabana Availability',
      breadcrumbs: isEs ? 'Estadías en Isla' : 'Overnight Stays',
      highlights: isEs
        ? [
            {
              title: 'Cabañas Frente al Mar y Sobre el Agua',
              desc: 'Alojamientos rústicos construidos en madera autóctona y paja de palma, ubicados directamente sobre la arena blanca o suspendidos sobre la laguna turquesa.',
            },
            {
              title: 'Opciones con Baño Privado y Compartido',
              desc: 'Cabañas en islas como Chichime Grande con baño privado en suite, o cabañas tradicionales con servicios higiénicos compartidos bien mantenidos.',
            },
            {
              title: 'Plan de 3 Comidas Diarias Incluidas',
              desc: 'Desayunos, almuerzos y cenas preparados con pesca fresca local, plátano, arroz con coco y frutas tropicales servidos por familias anfitrionas.',
            },
            {
              title: 'Excursiones Diarias en Bote',
              desc: 'Cada día de su estadía incluye una excursión en lancha hacia cayos vecinos deshabitados, arrecifes de coral y la Piscina Natural.',
            },
          ]
        : [
            {
              title: 'Beachfront & Overwater Cabanas',
              desc: 'Rustic island dwellings built with local hardwood and thatched palm roofs, positioned directly on the sand or standing over the shallow lagoon.',
            },
            {
              title: 'Private & Shared Bathroom Options',
              desc: 'Choose comfortable cabins with ensuite private bathrooms (such as on Isla Chichime Grande) or authentic traditional shared facility stays.',
            },
            {
              title: 'All Daily Meals Included',
              desc: 'Full island board featuring fresh seafood, coconut rice, fried plantains, and tropical fruit prepared by local Guna families.',
            },
            {
              title: 'Daily Boat Excursions to Outer Cays',
              desc: 'Every full day of your stay includes guided boat trips to neighboring uninhabited islands, barrier reef drop-offs, and starfish sandbanks.',
            },
          ],
      itinerary: isEs
        ? [
            { time: 'Día 1: Mañana', title: 'Traslado y Llegada a la Isla', desc: 'Salida 5:00 AM de Ciudad de Panamá en 4x4. Llegada a la isla asignada hacia las 10:00 AM y bienvenida por su anfitrión.' },
            { time: 'Día 1: Tarde', title: 'Almuerzo y Excursión en Bote', desc: 'Almuerzo fresco de bienvenida. Paseo en lancha para hacer snorkel en arrecifes cercanos y relajarse en playas vírgenes.' },
            { time: 'Día 1: Noche', title: 'Cena y Cielo Estrellado', desc: 'Cena típica en el comedor isleño. Noche apacible sin contaminación lumínica al arrullo de las olas del Caribe.' },
            { time: 'Días Intermedios', title: 'Días Completos de Desconexión', desc: 'Desayuno, nueva excursión a islas exteriores, tiempo de lectura, nado en aguas cristalinas y descanso total.' },
            { time: 'Día Final', title: 'Desayuno y Retorno', desc: 'Desayuno isleño. Salida en bote hacia Cartí Port (o late checkout opcional con almuerzo) y retorno a Ciudad de Panamá.' },
          ]
        : [
            { time: 'Day 1: Morning', title: 'Overland & Sea Transit', desc: '5:00 AM 4x4 departure from Panama City. Arrive on your host island by 10:00 AM, check in, and meet your local hosts.' },
            { time: 'Day 1: Afternoon', title: 'Lunch & Island Boat Excursion', desc: 'Fresh seafood lunch followed by an afternoon motorboat trip to nearby snorkeling reefs and secluded beaches.' },
            { time: 'Day 1: Evening', title: 'Dinner & Starlit Ocean Serenity', desc: 'Family-style dinner in the thatched dining area. Zero light pollution beneath Caribbean stars with waves breaking on the reef.' },
            { time: 'Intermediate Days', title: 'Full Days of Island Living', desc: 'Breakfast, morning boat navigation to outer cayes, swimming in calm lagoons, reading, and complete digital detox.' },
            { time: 'Departure Day', title: 'Morning Breakfast & Return Transfer', desc: 'Breakfast, morning boat transit to Cartí Port (or optional afternoon late checkout), arriving in Panama City by early evening.' },
          ],
      included: isEs
        ? [
            'Alojamiento en cabaña de playa (privada o compartida según reserva)',
            'Transporte terrestre compartido en 4x4 ida y vuelta desde Ciudad de Panamá',
            'Transporte marítimo compartido ida y vuelta desde Puerto Cartí a la isla',
            'Plan completo de comidas (Día 1: Almuerzo, Cena; Días completos: Desayuno, Almuerzo, Cena; Día salida: Desayuno)',
            'Excursión guiada diaria en bote a cayos y arrecifes cercanos',
            'Atención personalizada y coordinación directa con Petra',
          ]
        : [
            'Beach cabin accommodation (private or shared bathroom as selected)',
            'Shared round-trip 4x4 ground transportation from Panama City',
            'Shared round-trip motorboat transit between Cartí Port and host island',
            'Complete meal plan (Day 1: Lunch, Dinner; Intermediate days: Breakfast, Lunch, Dinner; Final day: Breakfast)',
            'Daily guided island-hopping boat excursions to reefs and neighboring cays',
            'Personal travel coordination and pre-arrival verification by Petra',
          ],
      excluded: isEs
        ? [
            'Entrada a la Comarca Guna Yala ($22 extranjeros / $7 nacionales en efectivo)',
            'Tasa portuaria ($5 por persona en efectivo)',
            'Bebidas embotelladas, cervezas, sodas y gastos personales',
            'Salida tardía opcional después del mediodía con almuerzo ($35 por persona)',
          ]
        : [
            'Guna Yala entrance checkpoint fee ($22 foreign / $7 resident in cash)',
            'Port tax ($5 per person in cash)',
            'Bottled beverages, beers, sodas, and personal snacks',
            'Optional afternoon late checkout with extra lunch ($35 per person)',
          ],
      faqs: isEs
        ? [
            {
              q: '¿Cómo son las cabañas y qué servicios tienen?',
              a: 'Son cabañas rústicas tradicionales de madera y paja. Cuentan con camas, mosquiteros y suelo de arena o madera. La electricidad proviene de paneles solares o generadores en horarios específicos (habitualmente de 6:30 PM a 10:00 PM).',
            },
            {
              q: '¿Hay agua dulce y cómo son los baños?',
              a: 'Las islas cuentan con depósitos de agua dulce para duchas y aseo. Cabañas como las de Chichime Grande ofrecen baños privados en suite, mientras que otras islas utilizan baños compartidos higiénicos.',
            },
            {
              q: '¿Hay señal de teléfono o internet Wi-Fi en las islas?',
              a: 'La señal celular es débil y la mayoría de las islas no disponen de conexión Wi-Fi. Recomendamos asumir el viaje como una valiosa oportunidad de desconexión digital en la naturaleza.',
            },
            {
              q: '¿Qué tipo de equipaje debo empacar?',
              a: 'Recomendamos maletas flexibles, bolsos deportivos o mochilas medianas. Las maletas rígidas de gran tamaño son difíciles de acomodar en las lanchas tradicionales. No olvide linterna de mano y batería externa (power bank).',
            },
          ]
        : [
            {
              q: 'What are the cabins like and what amenities are provided?',
              a: 'Cabins are authentic eco-rustic structures built from local wood and thatched palm. They feature comfortable beds, mosquito nets, and natural ventilation. Electricity is powered by solar or generators during scheduled evening hours (typically 6:30 PM–10:00 PM).',
            },
            {
              q: 'Is there fresh water and how do the bathrooms work?',
              a: 'Host islands have freshwater reserves for rinsing and showering. Properties like Chichime Grande feature private ensuite bathrooms with flushing toilets, while other islands have shared facilities.',
            },
            {
              q: 'Is there Wi-Fi or reliable phone coverage?',
              a: 'Cellular reception is faint and most outer islands have no Wi-Fi. We encourage guests to embrace a true digital detox away from emails and screens.',
            },
            {
              q: 'What type of luggage should I bring for an overnight stay?',
              a: 'Pack soft duffel bags or backpacks. Large hard-shell rolling suitcases are difficult to handle on small motorboats. Essential packing includes a headlamp/flashlight, portable power bank, and biodegradable toiletries.',
            },
          ],
    },

    'sailing': {
      h1: isEs
        ? 'Veleros y Catamaranes en San Blas'
        : 'Sailing & Private Charters',
      tagline: isEs
        ? 'Veleros monocasco y catamaranes privados, con experiencias de navegación personalizadas adaptadas a sus fechas de viaje y grupo.'
        : 'Private monohull sailboats and catamarans, with personalized sailing experiences tailored to your travel dates and group.',
      category: 'sailing' as ExperienceCategory,
      ctaText: isEs ? 'Solicitar Cotización de Velero' : 'Request Private Sailing Quote',
      breadcrumbs: isEs ? 'Veleros y Catamaranes' : 'Sailing Charters',
      highlights: isEs
        ? [
            {
              title: 'Navegación Exclusiva a Vela',
              desc: 'Impulsados por el viento caribeño, explore atolones alejados del turismo masivo como Cayos Holandeses, Coco Bandero y Cambombia.',
            },
            {
              title: 'Veleros Monocasco y Catamaranes',
              desc: 'Embarcaciones privadas con cabinas dobles independientes, salón interior, cubierta para tomar sol y auxiliar semirrígido (dinghy).',
            },
            {
              title: 'Capitán Dedicado y Pensión Completa',
              desc: 'Patrón profesional a cargo de la navegación y comidas gourmet preparadas a bordo con mariscos frescos, langosta en temporada y cocina internacional.',
            },
            {
              title: 'Equipo Náutico y Deportes Acuáticos',
              desc: 'Uso libre de tablas de paddleboard (SUP), equipos de snorkel completos para arrecifes profundos y kayaks para explorar cayos solitarios.',
            },
          ]
        : [
            {
              title: 'Exclusive Wind-Powered Cruising',
              desc: 'Harness the trade winds to reach untouched outer atolls beyond the reach of standard day tours, including Cayos Holandeses and Coco Bandero.',
            },
            {
              title: 'Private Monohull & Catamaran Options',
              desc: 'Charters featuring private double cabins, spacious salons, open trampolines, shaded cockpits, and motorized dinghies for island landings.',
            },
            {
              title: 'Dedicated Skipper & Full Board',
              desc: 'Experienced captain and crew managing all navigation, with fresh meals prepared daily featuring Caribbean seafood, tropical fruit, and provisions.',
            },
            {
              title: 'Water Sports Gear Included',
              desc: 'Complimentary stand-up paddleboards (SUP), complete snorkeling gear for deep reef drop-offs, and kayaks for exploring uninhabited islets.',
            },
          ],
      itinerary: isEs
        ? [
            { time: 'Día 1: Embarque', title: 'Recepción y Navegación Inicial', desc: 'Traslado en 4x4 desde Ciudad de Panamá hasta el puerto, embarque en el velero, cóctel de bienvenida y primer fondeo en aguas tranquilas.' },
            { time: 'Día 2: Atolones Exteriores', title: 'Cayos Holandeses y Arrecife Profundo', desc: 'Navegación matutina hacia la barrera exterior. Snorkel en aguas de 20 metros de visibilidad y paddleboard entre cayos vírgenes.' },
            { time: 'Día 3: Coco Bandero', title: 'Playas Secretas y Noche Fondeados', desc: 'Visita a pequeños cayos de arena con palmeras solitarias. Atardecer caribeño en cubierta y cena bajo el firmamento.' },
            { time: 'Días Adicionales', title: 'Itinerario a la Medida', desc: 'Flexibilidad total para navegar hacia comunidades tradicionales o fondear en bahías completamente desiertas.' },
            { time: 'Día Final: Desembarque', title: 'Último Baño y Retorno', desc: 'Desayuno a bordo, navegación de vuelta a puerto Cartí y traslado 4x4 de regreso a Ciudad de Panamá.' },
          ]
        : [
            { time: 'Day 1: Embarkation', title: 'Welcome Aboard & First Anchorage', desc: 'Morning 4x4 transfer from Panama City to port, dinghy transfer to your charter boat, welcome briefing, and initial sail to a calm protected cay.' },
            { time: 'Day 2: Outer Barrier Reefs', title: 'Cayos Holandeses & Deep Wall Snorkel', desc: 'Morning navigation under sail to outer atolls. Snorkel in crystal clarity with 20+ meter visibility and paddleboard between untouched sandbanks.' },
            { time: 'Day 3: Coco Bandero Cays', title: 'Secluded Cays & Sunset Dining', desc: 'Anchor in picturesque turquoise lagoons. Swim to uninhabited micro-islets, enjoy sundowners on deck, and dine under canopy of stars.' },
            { time: 'Extended Days', title: 'Fully Personalized Voyage', desc: 'Complete flexibility to tailor stops: visit remote traditional Guna villages, fish offshore, or remain anchored in tranquil seclusion.' },
            { time: 'Final Day: Disembarkation', title: 'Final Morning Swim & Homeward Transit', desc: 'Breakfast on deck, short morning sail to Cartí Port, and private or shared 4x4 return journey back to Panama City.' },
          ],
      included: isEs
        ? [
            'Uso exclusivo del velero o catamarán privado con tripulación',
            'Capitán experimentado a cargo de la navegación y seguridad marítima',
            'Todas las comidas a bordo (desayunos, almuerzos, cenas y aperitivos)',
            'Agua purificada, café, té y refrescos a bordo',
            'Uso libre de tablas de paddleboard (SUP) y equipo de snorkel',
            'Bote auxiliar con motor para desembarques en las islas',
            'Combustible del barco y tasas de fondeo en la comarca',
          ]
        : [
            'Exclusive private charter of sailboat or catamaran with crew',
            'Licensed captain managing navigation, anchoring, and maritime safety',
            'Full board meals prepared on board (breakfast, lunch, dinner, and snacks)',
            'Filtered water, coffee, tea, and non-alcoholic refreshments',
            'Complimentary use of stand-up paddleboards (SUP) and snorkeling masks',
            'Motorized dinghy for island shore landings and beach visits',
            'Boat fuel, marine insurance, and comarca anchorage permits',
          ],
      excluded: isEs
        ? [
            'Transporte terrestre 4x4 desde Ciudad de Panamá al puerto (coordinado por separado)',
            'Impuesto de entrada a la Comarca Guna Yala ($22 extranjeros / $7 nacionales en efectivo)',
            'Tasa de puerto ($5 por persona en efectivo)',
            'Bebidas alcohólicas especiales (los clientes pueden traer sus botellas preferidas)',
            'Propinas para la tripulación',
          ]
        : [
            '4x4 overland transfer between Panama City and Cartí Port (coordinated upon request)',
            'Guna Yala entrance checkpoint fee ($22 foreign / $7 resident cash)',
            'Port tax ($5 per person cash)',
            'Special alcoholic beverages or spirits (guests welcome to bring preferences aboard)',
            'Crew gratuities',
          ],
      faqs: isEs
        ? [
            {
              q: '¿Cuál es la diferencia entre un catamarán y un velero monocasco?',
              a: 'El catamarán cuenta con dos cascos, lo que le otorga mayor estabilidad, menos escora (inclinación) al navegar, mayor espacio en cubierta y salón más amplio. El velero monocasco ofrece la sensación náutica clásica y romántica de la navegación tradicional.',
            },
            {
              q: '¿Es seguro navegar en San Blas?',
              a: 'San Blas se encuentra completamente fuera del cinturón de huracanes del Caribe. Sus aguas interiores están protegidas por extensas barreras de coral que disipan el oleaje oceánico, ofreciendo fondeos en calma absoluta.',
            },
            {
              q: '¿Cómo se coordina el traslado hasta el barco?',
              a: 'Coordinamos su traslado en 4x4 desde cualquier hotel en Ciudad de Panamá hasta Puerto Cartí. Al llegar, el auxiliar del barco (dinghy) o una lancha local le trasladará directamente al velero.',
            },
            {
              q: '¿Puedo personalizar el itinerario de navegación?',
              a: 'Sí. Todos los chárteres son privados y adaptables a sus preferencias de viaje. Petra y el capitán diseñarán el itinerario óptimo según los días contratados y el estado del viento.',
            },
          ]
        : [
            {
              q: 'What is the difference between a catamaran and a monohull sailboat?',
              a: 'A catamaran has twin hulls providing exceptional stability, virtually zero heel (tilting) while under sail, spacious deck trampolines, and a large central salon. A monohull provides a romantic, classic sailing feel favored by sailing purists.',
            },
            {
              q: 'Is sailing in San Blas safe from storms?',
              a: 'San Blas lies entirely outside the Caribbean hurricane belt. Furthermore, the archipelago is buffered by hundreds of coral reefs that block open ocean swells, creating calm, lake-like anchorages.',
            },
            {
              q: 'How do we reach the sailboat from Panama City?',
              a: 'We coordinate round-trip 4x4 transfers from any hotel or residence in Panama City to Cartí Port. Upon arrival, the boat dinghy or licensed Guna launch transfers you directly to your yacht.',
            },
            {
              q: 'Can we customize our sailing route and island stops?',
              a: 'Yes, absolutely. Because our charters are 100% private, you dictate the pace. Petra and your captain will recommend the best outer atolls based on weather, wind, and your travel wishes.',
            },
          ],
    },
  };

  const currentContent = content[experienceType];
  const categoryPackages = getPackagesByParentCategory(experienceType);
  const categoryPath = isEs ? `/es/san-blas-${experienceType}` : `/san-blas-${experienceType}`;
  const categoryOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : SITE_ORIGIN;
  const categoryShareUrl = `${categoryOrigin}${categoryPath}`;

  const handleOpenCategoryBooking = () => {
    onOpenBooking(currentContent.category);
  };

  const navigateToCategoryOrPackageUrl = (url: string) => {
    if (onNavigateToUrl) {
      onNavigateToUrl(url);
    } else if (typeof window !== 'undefined') {
      window.history.pushState({}, '', url);
      window.dispatchEvent(new Event('popstate'));
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  const handleCategorySwitch = (cat: LandingExperienceType, url: string, e: React.MouseEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    if (cat === experienceType) return;
    navigateToCategoryOrPackageUrl(url);
  };

  const handleOpenCategoryPackage = (e: React.MouseEvent<HTMLAnchorElement>, pkg: PackageRouteEntry, pkgUrl: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    if (onOpenPackage) {
      onOpenPackage(pkg);
    } else {
      navigateToCategoryOrPackageUrl(pkgUrl);
    }
  };

  const getSiblingExperience = (target: LandingExperienceType) => {
    if (target === 'day-trips') {
      return {
        url: isEs ? '/es/san-blas-day-trips' : '/san-blas-day-trips',
        title: isEs ? 'Pasadías en San Blas' : 'Day Trips from Panama City',
        desc: isEs ? 'Excursión de día completo visitando 2-3 islas y la Piscina Natural.' : 'Full-day island hopping visiting coral reefs and starfish sandbanks.',
        img: '/pictures/10 Boat Day Tour.jpg',
      };
    }
    if (target === 'overnight-stays') {
      return {
        url: isEs ? '/es/san-blas-overnight-stays' : '/san-blas-overnight-stays',
        title: isEs ? 'Estadías y Cabañas en Isla' : 'Overnight Island Stays',
        desc: isEs ? 'Alojamiento en cabañas rústicas de playa con comidas y paseos diarios.' : 'Beachfront cabana stays with 3 daily meals and guided boat excursions.',
        img: '/pictures/04 Franklin.jpg',
      };
    }
    return {
      url: isEs ? '/es/san-blas-sailing' : '/san-blas-sailing',
      title: isEs ? 'Veleros y Catamaranes' : 'Sailing & Private Charters',
      desc: isEs ? 'Navegación privada a vela por atolones vírgenes y Cayos Holandeses.' : 'Private liveaboard charters navigating remote outer atolls with captain.',
      img: '/pictures/catamaran.jpg',
    };
  };

  const sibling1Key: LandingExperienceType = experienceType === 'day-trips' ? 'overnight-stays' : 'day-trips';
  const sibling2Key: LandingExperienceType = experienceType === 'sailing' ? 'overnight-stays' : 'sailing';

  const sibling1 = getSiblingExperience(sibling1Key);
  const sibling2 = getSiblingExperience(sibling2Key);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F2] text-[#173D36] selection:bg-[#E2D2BB] selection:text-[#173D36] font-sans">
      {/* 1. Header Navigation */}
      <Navbar
        currentLang={currentLang}
        onLanguageChange={onLanguageChange}
        onOpenPlanner={handleOpenCategoryBooking}
      />

      {/* 2. Compact Split Editorial Hero Matching Experience Portal */}
      <header className="relative bg-[#071722] text-[#FAF8F2] pt-[74px] sm:pt-[84px] border-b border-[#C5A46B]/35 overflow-hidden">
        {/* Top Utility & Responsive Category Switching Strip */}
        <div className="relative z-20 border-b border-[#C5A46B]/20 bg-[#071722]/90 backdrop-blur-md">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <nav aria-label="Breadcrumb" className="flex items-center justify-between sm:justify-start gap-2 text-xs font-mono tracking-wider text-[#C8AC75]">
              <a
                href={isEs ? '/?lang=es#experiences' : '/#experiences'}
                onClick={(e) => {
                  e.preventDefault();
                  onBackToHome();
                }}
                className="inline-flex items-center gap-1.5 text-[#FAF8F2] hover:text-[#E2D2BB] transition-colors cursor-pointer font-medium"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
                <span>{isEs ? 'Volver a las experiencias' : 'Back to Experiences'}</span>
              </a>
              <span className="text-[#C8AC75]/40 hidden lg:inline">/</span>
              <span className="text-[#E2D2BB] font-medium hidden lg:inline">{currentContent.breadcrumbs}</span>
              <div className="sm:hidden">
                <SharePackageButton
                  shareUrl={categoryShareUrl}
                  packageTitle={currentContent.h1}
                  currentLang={currentLang}
                  variant="outline"
                />
              </div>
            </nav>

            {/* Centered Responsive Dark-Emerald Category Navigation Bar */}
            <nav
              aria-label={isEs ? 'Categorías de experiencias' : 'Experience categories'}
              className="grid grid-cols-3 sm:inline-flex items-center gap-1 bg-[#0B2924]/90 p-1 rounded-2xl border border-[#C5A46B]/30 text-[10px] sm:text-[11px] font-mono uppercase tracking-wider w-full sm:w-auto"
            >
              <a
                href={isEs ? '/es/san-blas-day-trips' : '/san-blas-day-trips'}
                onClick={(e) => handleCategorySwitch('day-trips', isEs ? '/es/san-blas-day-trips' : '/san-blas-day-trips', e)}
                aria-current={experienceType === 'day-trips' ? 'page' : undefined}
                className={`min-h-[34px] px-2 sm:px-3.5 py-1.5 rounded-xl transition-all flex items-center justify-center gap-1.5 text-center leading-tight ${
                  experienceType === 'day-trips'
                    ? 'bg-[#C5A46B] text-[#071722] font-bold shadow-xs'
                    : 'text-[#FAF8F2]/85 hover:text-white hover:bg-white/10'
                }`}
              >
                <Sun className="w-3 h-3 shrink-0 hidden sm:inline" />
                <span className="truncate">{isEs ? 'Pasadías' : 'Day Tours'}</span>
              </a>
              <a
                href={isEs ? '/es/san-blas-overnight-stays' : '/san-blas-overnight-stays'}
                onClick={(e) => handleCategorySwitch('overnight-stays', isEs ? '/es/san-blas-overnight-stays' : '/san-blas-overnight-stays', e)}
                aria-current={experienceType === 'overnight-stays' ? 'page' : undefined}
                className={`min-h-[34px] px-2 sm:px-3.5 py-1.5 rounded-xl transition-all flex items-center justify-center gap-1.5 text-center leading-tight ${
                  experienceType === 'overnight-stays'
                    ? 'bg-[#C5A46B] text-[#071722] font-bold shadow-xs'
                    : 'text-[#FAF8F2]/85 hover:text-white hover:bg-white/10'
                }`}
              >
                <Moon className="w-3 h-3 shrink-0 hidden sm:inline" />
                <span className="truncate">{isEs ? 'Estadías' : 'Overnight Stays'}</span>
              </a>
              <a
                href={isEs ? '/es/san-blas-sailing' : '/san-blas-sailing'}
                onClick={(e) => handleCategorySwitch('sailing', isEs ? '/es/san-blas-sailing' : '/san-blas-sailing', e)}
                aria-current={experienceType === 'sailing' ? 'page' : undefined}
                className={`min-h-[34px] px-2 sm:px-3.5 py-1.5 rounded-xl transition-all flex items-center justify-center gap-1.5 text-center leading-tight ${
                  experienceType === 'sailing'
                    ? 'bg-[#C5A46B] text-[#071722] font-bold shadow-xs'
                    : 'text-[#FAF8F2]/85 hover:text-white hover:bg-white/10'
                }`}
              >
                <Anchor className="w-3 h-3 shrink-0 hidden sm:inline" />
                <span className="truncate">{isEs ? 'Veleros' : 'Sailing & Charters'}</span>
              </a>
            </nav>

            <div className="hidden sm:block shrink-0">
              <SharePackageButton
                shareUrl={categoryShareUrl}
                packageTitle={currentContent.h1}
                currentLang={currentLang}
                variant="outline"
              />
            </div>
          </div>
        </div>

        {/* Split Editorial Hero: Left 45% Typography / Right 55% Vivid Authentic Photography */}
        <div className="relative w-full grid grid-cols-1 lg:grid-cols-[45%_55%] items-stretch">
          <div className="relative z-10 px-4 sm:px-6 lg:pl-[max(2rem,calc((100vw-75rem)/2+2rem))] lg:pr-8 py-8 lg:py-9 flex flex-col justify-center bg-gradient-to-br from-[#071722] via-[#0B2924] to-[#0E362E] lg:min-h-[324px]">
            <div className="space-y-3 max-w-xl">
              <div className="inline-flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.22em] text-[#E2D2BB]">
                <span className="w-6 h-px bg-[#C5A46B]" />
                <span>
                  {experienceType === 'day-trips'
                    ? isEs
                      ? 'Excursiones de 1 Día · Guna Yala'
                      : 'Full-Day Expeditions · Guna Yala'
                    : experienceType === 'overnight-stays'
                    ? isEs
                      ? 'Islas Anfitrionas · Cabañas Frente al Mar'
                      : 'Private Island Sanctuaries · 7 Host Islands'
                    : isEs
                    ? 'Navegación Privada · Chárteres a Vela'
                    : 'Private Sailing · Outer Atoll Charters'}
                </span>
              </div>

              <h1 className="text-3xl sm:text-4xl lg:text-[2.45rem] font-serif font-normal text-white tracking-tight leading-[1.12]">
                {currentContent.h1}
              </h1>

              <p className="text-sm sm:text-base text-[#E2D2BB]/95 font-light leading-relaxed">
                {currentContent.tagline}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/8 border border-[#C5A46B]/35 text-[11px] font-mono text-[#F7E8C8]">
                  <Sparkles className="w-3.5 h-3.5 text-[#C5A46B]" />
                  <span>
                    {categoryPackages.length}{' '}
                    {isEs
                      ? categoryPackages.length === 1
                        ? 'Opción Disponible'
                        : 'Opciones Disponibles'
                      : categoryPackages.length === 1
                      ? 'Curated Option'
                      : 'Curated Options'}
                  </span>
                </span>

                <button
                  type="button"
                  onClick={() => {
                    setActiveGuideTab('itinerary');
                    const el = document.getElementById('itinerary');
                    el?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="px-3.5 py-1.5 bg-white/10 text-[#FAF8F2] hover:text-white text-[11px] font-mono uppercase tracking-wider rounded-xl hover:bg-white/20 transition-colors border border-white/25 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{isEs ? 'Ver Itinerario' : 'Itinerary & Logistics'}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#C5A46B]" />
                </button>
              </div>
            </div>
          </div>

          {/* Right 55% Vivid Unmasked Destination Photo — Full Bleed & Absolute-Fitted */}
          <div className="relative w-full h-[220px] sm:h-[260px] lg:h-auto lg:min-h-[324px] overflow-hidden bg-[#071722]">
            <img
              src={
                experienceType === 'day-trips'
                  ? '/pictures/perrochico.jpg'
                  : experienceType === 'overnight-stays'
                  ? '/pictures/multidaytravel.jpg'
                  : '/pictures/catamaran.jpg'
              }
              alt={currentContent.h1}
              className={`absolute inset-0 w-full h-full object-cover ${
                experienceType === 'day-trips'
                  ? 'object-[52%_48%]'
                  : experienceType === 'overnight-stays'
                  ? 'object-[62%_66%]'
                  : 'object-[52%_68%]'
              }`}
            />
            {/* Smooth Emerald Seam Gradient on Desktop Left Edge + Gentle Top Vignette on Mobile */}
            <div className="hidden lg:block absolute inset-y-0 left-0 w-32 bg-gradient-to-r from-[#0E362E] via-[#0E362E]/60 to-transparent pointer-events-none" />
            <div className="lg:hidden absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-[#0E362E] to-transparent pointer-events-none" />
          </div>
        </div>
      </header>

      {/* 3. Immediate Category Package Grid & Experience Details */}
      <main className="flex-1 max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-7 pb-16 sm:pb-24 space-y-16 w-full animate-portal-hero">
        {/* Direct Individual Packages Showcase Immediately Below Header */}
        {categoryPackages.length > 0 && (
          <section id="packages" className="space-y-6 scroll-mt-24 sm:scroll-mt-28">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div className="space-y-1">
                <span className="text-xs font-mono uppercase tracking-[0.2em] text-[#C5A46B] font-semibold block">
                  {experienceType === 'day-trips'
                    ? isEs
                      ? 'Excursiones de 1 Día'
                      : 'San Blas Day Tours'
                    : experienceType === 'overnight-stays'
                    ? isEs
                      ? 'Islas Anfitrionas y Expediciones'
                      : 'Host Islands & Multi-Day'
                    : isEs
                    ? 'Embarcaciones y Tours Privados'
                    : 'Private Vessels & Custom Tours'}
                </span>
                <h2 className="text-2xl sm:text-3xl font-serif font-bold text-[#173D36]">
                  {experienceType === 'day-trips'
                    ? isEs
                      ? 'Elige Tu Pasadía'
                      : 'Choose Your Day Tour'
                    : experienceType === 'overnight-stays'
                    ? isEs
                      ? 'Elige Tu Isla o Expedición Multidía'
                      : 'Choose Your Host Island or Expedition'
                    : isEs
                    ? 'Elige Tu Velero o Experiencia Privada'
                    : 'Choose Your Private Charter or Tour'}
                </h2>
              </div>
            </div>

            <div
              className={`grid grid-cols-1 gap-6 sm:gap-8 items-stretch ${
                categoryPackages.length === 2
                  ? 'md:grid-cols-2'
                  : categoryPackages.length === 3
                  ? 'md:grid-cols-3'
                  : 'md:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {categoryPackages.map((pkg) => {
                const pkgUrl = getPackageUrl(pkg, currentLang);
                const pkgShareUrl = getPackageUrl(pkg, currentLang, true);
                const departureLocation =
                  pkg.id === 'day-tour-panama-city'
                    ? isEs
                      ? 'Salida: Ciudad de Panamá (Recogida 4x4)'
                      : 'Departure: Panama City (Hotel 4x4 Pickup)'
                    : pkg.id === 'day-tour-port'
                    ? isEs
                      ? 'Salida: Puerto Cartí (Embarque Directo)'
                      : 'Departure: Cartí Port (Direct Port Boarding)'
                    : pkg.parentCategory === 'overnight-stays'
                    ? isEs
                      ? 'Salida: Ciudad de Panamá · Traslados 4x4 y Bote'
                      : 'Departure: Panama City · 4x4 & Boat Included'
                    : isEs
                    ? 'Salida: Puerto Cartí / Ciudad de Panamá'
                    : 'Departure: Cartí Port / Panama City';

                const isSailingVessel = isSailingVesselPackage(pkg);

                if (isSailingVessel) {
                  return (
                    <SailingPackageCard
                      key={pkg.id}
                      pkg={pkg}
                      currentLang={currentLang}
                      onOpenPackage={(selectedPkg) => {
                        if (onOpenPackage) {
                          onOpenPackage(selectedPkg);
                        } else {
                          navigateToCategoryOrPackageUrl(getPackageUrl(selectedPkg, currentLang));
                        }
                      }}
                      onOpenBooking={onOpenBooking}
                    />
                  );
                }

                return (
                  <article
                    key={pkg.id}
                    className="bg-white border border-[#E2D2BB] hover:border-[#C5A46B] rounded-3xl overflow-hidden shadow-sm hover:shadow-xl transition-all flex flex-col justify-between group h-full"
                  >
                    <div>
                      <a
                        href={pkgUrl}
                        onClick={(e) => handleOpenCategoryPackage(e, pkg, pkgUrl)}
                        className={`block relative aspect-[16/10] bg-[#071722] overflow-hidden ${
                          isSailingVessel ? 'p-2.5 sm:p-3 flex items-center justify-center' : ''
                        }`}
                      >
                        <img
                          src={pkg.image}
                          alt={pkg.title[currentLang]}
                          className={`w-full h-full ${
                            isSailingVessel
                              ? 'object-contain group-hover:scale-[1.03]'
                              : 'object-cover group-hover:scale-105'
                          } transition-transform duration-500`}
                          loading="eager"
                        />
                        {!isSailingVessel && (
                          <>
                            <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent pointer-events-none" />
                            <div className="absolute bottom-3 left-3 bg-[#071722]/90 backdrop-blur-md text-[#F7E8C8] text-xs font-mono font-semibold px-3 py-1 rounded-xl border border-[#C5A46B]/40">
                              {pkg.duration[currentLang]}
                            </div>
                          </>
                        )}
                      </a>

                      <div className="p-5 sm:p-6 space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#173D36]/80 font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-[#C5A46B] shrink-0" />
                            <span>{departureLocation}</span>
                          </span>
                          {isSailingVessel && (
                            <span className="inline-flex items-center gap-1 text-[#53645E]">
                              <Clock className="w-3.5 h-3.5 text-[#55B8B3] shrink-0" />
                              <span>{pkg.duration[currentLang]}</span>
                            </span>
                          )}
                        </div>

                        <h3 className="text-xl sm:text-2xl font-serif font-bold text-[#173D36] leading-snug">
                          <a
                            href={pkgUrl}
                            onClick={(e) => handleOpenCategoryPackage(e, pkg, pkgUrl)}
                            className="hover:underline"
                          >
                            {pkg.title[currentLang]}
                          </a>
                        </h3>

                        <p className="text-xs sm:text-sm text-[#4A5568] font-light leading-relaxed">
                          {pkg.subtitle[currentLang]}
                        </p>

                        {/* Price & Applicable Tax Block Inside Card */}
                        <div className="p-3.5 rounded-2xl bg-[#FAF8F2] border border-[#E2D2BB] space-y-1">
                          <div className="text-sm sm:text-base font-mono font-bold text-[#173D36]">
                            {pkg.id === 'day-tour-panama-city'
                              ? dayTourRatesDisplay.headline
                              : pkg.id === 'day-tour-port'
                              ? dayTourRatesDisplay.portHeadline
                              : pkg.priceHeadline[currentLang]}
                          </div>
                          {pkg.priceSubline && (
                            <p className="text-[11px] font-mono text-[#53645E]">
                              {pkg.id === 'day-tour-panama-city'
                                ? dayTourRatesDisplay.subline
                                : pkg.priceSubline[currentLang]}
                            </p>
                          )}
                        </div>

                        {/* Key Verified Inclusions */}
                        <div className="space-y-1.5 pt-1">
                          <span className="text-[10px] font-mono uppercase tracking-widest text-[#C5A46B] font-semibold block">
                            {isEs ? 'Incluye:' : 'Key Inclusions:'}
                          </span>
                          <ul className="space-y-1.5 text-xs text-[#2D3748] font-light">
                            {pkg.included[currentLang].slice(0, 4).map((inc, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <Check className="w-3.5 h-3.5 text-[#55B8B3] shrink-0 mt-0.5" />
                                <span>{inc}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="px-5 sm:px-6 pb-5 sm:pb-6 pt-2 space-y-2.5 border-t border-[#F0E7D8]">
                      <div className="flex flex-wrap items-center gap-2.5 pt-2">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenBooking(
                              pkg.plannerCategory,
                              pkg.plannerDayTourPackageId,
                              pkg.plannerOvernightIslandId
                            )
                          }
                          className="flex-1 min-w-[140px] min-h-[44px] py-2.5 px-4 rounded-xl bg-[#173D36] hover:bg-[#1f5047] text-white text-xs font-mono font-semibold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                        >
                          <Calendar className="w-3.5 h-3.5 text-[#C5A46B]" />
                          <span>{pkg.kind === 'day-tour' ? (isEs ? 'Reservar' : 'Book Now') : isEs ? 'Consultar' : 'Request'}</span>
                        </button>

                        <a
                          href={pkgUrl}
                          onClick={(e) => handleOpenCategoryPackage(e, pkg, pkgUrl)}
                          className="min-h-[44px] py-2.5 px-4 rounded-xl bg-[#FAF8F2] hover:bg-[#F0E7D8] border border-[#E2D2BB] text-[#173D36] text-xs font-mono font-semibold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5"
                        >
                          <span>{isEs ? 'Explorar Paquete' : 'Explore Package'}</span>
                          <ArrowRight className="w-3.5 h-3.5 text-[#C5A46B]" />
                        </a>
                      </div>

                      <div className="flex items-center justify-end">
                        <SharePackageButton
                          shareUrl={pkgShareUrl}
                          packageTitle={pkg.title[currentLang]}
                          currentLang={currentLang}
                          variant="subtle"
                        />
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Compact Tabbed Category Logistics & Traveler Guide */}
        <section
          id="itinerary"
          className="bg-white border border-[#E2D2BB] rounded-3xl p-5 sm:p-8 shadow-xs space-y-6 scroll-mt-24 sm:scroll-mt-28"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#E2D2BB] pb-4">
            <div>
              <span className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#C5A46B] font-semibold block">
                {isEs ? 'Guía de la Categoría' : 'Category Logistics & Guide'}
              </span>
              <h2 className="text-xl sm:text-2xl font-serif font-bold text-[#173D36]">
                {isEs ? 'Detalles Prácticos e Itinerario' : 'Highlights, Schedule & Cash Fees'}
              </h2>
            </div>

            <div
              role="tablist"
              aria-label={isEs ? 'Guía de categoría' : 'Category guide sections'}
              className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5 scrollbar-none"
            >
              {[
                { id: 'highlights' as const, label: isEs ? 'Destacados' : 'Highlights' },
                { id: 'itinerary' as const, label: isEs ? 'Itinerario' : 'Itinerary' },
                { id: 'inclusions' as const, label: isEs ? 'Incluye / Tasas' : 'Inclusions & Fees' },
                { id: 'faq' as const, label: 'FAQ' },
              ].map((tab) => {
                const isTabActive = activeGuideTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    type="button"
                    aria-selected={isTabActive}
                    onClick={() => setActiveGuideTab(tab.id)}
                    className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-mono uppercase tracking-wider whitespace-nowrap shrink-0 transition-all cursor-pointer border ${
                      isTabActive
                        ? 'bg-[#173D36] text-white border-[#173D36] font-semibold'
                        : 'bg-[#FAF8F2] text-[#53645E] border-[#E2D2BB] hover:border-[#C5A46B] hover:text-[#173D36]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {activeGuideTab === 'highlights' && (
            <div role="tabpanel" className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
              {currentContent.highlights.map((item, idx) => (
                <div
                  key={idx}
                  className="bg-[#FAF8F2] border border-[#E2D2BB] rounded-2xl p-5 space-y-2"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-lg bg-[#173D36]/10 text-[#173D36] flex items-center justify-center font-serif font-bold text-xs shrink-0">
                      0{idx + 1}
                    </span>
                    <h3 className="text-base sm:text-lg font-serif font-bold text-[#173D36]">
                      {item.title}
                    </h3>
                  </div>
                  <p className="text-xs sm:text-sm text-[#4A5568] leading-relaxed font-light">
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          )}

          {activeGuideTab === 'itinerary' && (
            <div role="tabpanel" className="space-y-5">
              {currentContent.itinerary.map((step, idx) => (
                <div key={idx} className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-6 border-l-2 border-[#C5A46B] pl-4 sm:pl-5 relative">
                  <div className="w-2.5 h-2.5 rounded-full bg-[#C5A46B] absolute -left-[6px] top-1.5" />
                  <div className="sm:w-44 shrink-0 font-mono text-xs font-semibold text-[#C5A46B] tracking-wider">
                    {step.time}
                  </div>
                  <div className="space-y-1 flex-1">
                    <h3 className="font-serif font-bold text-[#173D36] text-base">
                      {step.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-[#4A5568] font-light leading-relaxed">
                      {step.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeGuideTab === 'inclusions' && (
            <div role="tabpanel" className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="bg-[#FAF8F2] border border-emerald-600/30 rounded-2xl p-5 space-y-3">
                <div className="flex items-center gap-2 border-b border-emerald-200/70 pb-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                  <h3 className="text-base font-serif font-bold text-emerald-950">
                    {isEs ? 'Qué Incluye el Paquete' : 'What is Included'}
                  </h3>
                </div>
                <ul className="space-y-2 text-xs sm:text-sm text-[#2D3748]">
                  {currentContent.included.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="text-emerald-700 font-bold">✓</span>
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="bg-[#FAF8F2] border border-amber-600/30 rounded-2xl p-5 space-y-3">
                <div className="flex items-center gap-2 border-b border-amber-200/70 pb-2.5">
                  <AlertCircle className="w-5 h-5 text-amber-700 shrink-0" />
                  <h3 className="text-base font-serif font-bold text-amber-950">
                    {isEs ? 'No Incluido · Pagos en Efectivo' : 'Excluded · Cash Payments on Site'}
                  </h3>
                </div>
                <ul className="space-y-2 text-xs sm:text-sm text-[#2D3748]">
                  {currentContent.excluded.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="text-amber-700 font-bold">•</span>
                      <span className="leading-relaxed">{item}</span>
                    </li>
                  ))}
                </ul>
                <p className="pt-2 border-t border-amber-200/60 text-[11px] text-amber-900/80 italic">
                  {isEs
                    ? 'Nota: En Guna Yala no hay cajeros automáticos ni terminales de tarjetas; lleve pasaporte físico original.'
                    : 'Note: Zero ATMs or card terminals in Guna Yala; original physical passport is mandatory.'}
                </p>
              </div>
            </div>
          )}

          {activeGuideTab === 'faq' && (
            <div role="tabpanel" className="space-y-2.5">
              {currentContent.faqs.map((faq, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div
                    key={idx}
                    className="bg-[#FAF8F2] border border-[#E2D2BB] rounded-xl overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleFaq(idx)}
                      className="w-full px-5 py-3.5 text-left flex items-center justify-between gap-4 font-serif font-bold text-sm text-[#173D36] hover:bg-white transition-colors cursor-pointer"
                    >
                      <span>{faq.q}</span>
                      <ChevronDown className={`w-4 h-4 text-[#C5A46B] shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 pt-1 text-xs sm:text-sm text-[#4A5568] leading-relaxed border-t border-[#E2D2BB]/50 font-light">
                        {faq.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Compact Booking CTA & Other Categories Switcher */}
        <section className="bg-gradient-to-r from-[#071722] via-[#0B2924] to-[#071722] text-[#FAF8F2] rounded-3xl p-6 sm:p-10 border-2 border-[#C5A46B] shadow-xl flex flex-col lg:flex-row items-center justify-between gap-6">
          <div className="space-y-2 text-center lg:text-left max-w-xl">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono tracking-widest uppercase text-[#C8AC75]">
              <Sparkles className="w-3.5 h-3.5 text-[#C5A46B]" />
              <span>{isEs ? 'Coordinación Directa con Petra' : 'Direct Coordination with Petra'}</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-serif font-normal text-white">
              {isEs ? '¿Listo para Reservar San Blas?' : 'Ready to Plan Your San Blas Trip?'}
            </h2>
            <p className="text-xs sm:text-sm text-[#E2D2BB] font-light">
              {isEs
                ? 'Seleccione fechas y viajeros para iniciar su reserva o escríbanos directo por WhatsApp.'
                : 'Select your travel dates and guests to reserve online or message Petra directly on WhatsApp.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3 shrink-0 w-full lg:w-auto">
            <button
              type="button"
              onClick={handleOpenCategoryBooking}
              className="w-full sm:w-auto min-h-[44px] px-7 py-3 bg-[#C5A46B] text-[#071722] text-xs font-mono font-bold uppercase tracking-wider rounded-xl hover:bg-[#d8b87d] transition-all shadow-lg cursor-pointer flex items-center justify-center gap-2"
            >
              <Calendar className="w-4 h-4" />
              <span>{currentContent.ctaText}</span>
            </button>
            <a
              href="https://wa.me/50764443649"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto min-h-[44px] px-5 py-3 bg-white/10 text-white text-xs font-mono uppercase tracking-wider rounded-xl hover:bg-white/15 transition-colors border border-[#C5A46B]/40 flex items-center justify-center gap-2"
            >
              <span>WhatsApp</span>
            </a>
          </div>
        </section>

        {/* Compact Cross-Navigation Bar */}
        <section className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2 border-t border-[#E2D2BB] text-xs font-mono">
          <span className="uppercase tracking-widest text-[#C5A46B] font-semibold">
            {isEs ? 'Otras Categorías:' : 'Other Travel Styles:'}
          </span>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {[sibling1, sibling2].map((sib) => (
              <a
                key={sib.url}
                href={sib.url}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigateToCategoryOrPackageUrl(sib.url);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white border border-[#E2D2BB] hover:border-[#C5A46B] text-[#173D36] font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <span>{sib.title}</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#C5A46B]" />
              </a>
            ))}
          </div>
        </section>
      </main>

      {/* 10. Footer */}
      <Footer
        currentLang={currentLang}
        onLanguageChange={onLanguageChange}
        onOpenPlanner={handleOpenCategoryBooking}
      />
    </div>
  );
};
