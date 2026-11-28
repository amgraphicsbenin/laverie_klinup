// Configuration et moteur de rendu des messages WhatsApp automatiques (Création -> Livraison)

export const WHATSAPP_VARIABLES_CATALOG = {
  prenom: { key: 'prenom', label: 'Prénom client', example: 'Jean' },
  nom: { key: 'nom', label: 'Nom client', example: 'Dupont' },
  client: { key: 'client', label: 'Nom complet', example: 'Jean Dupont' },
  reference: { key: 'reference', label: 'Réf. commande', example: 'CMD-2048' },
  articles: { key: 'articles', label: 'Articles', example: '3x Chemise, 2x Pantalon' },
  urgence: { key: 'urgence', label: 'Urgence', example: 'Normal' },
  mode_reglement: { key: 'mode_reglement', label: 'Mode règlement', example: 'Espèces' },
  total: { key: 'total', label: 'Montant total', example: '7 500 FCFA' },
  avance: { key: 'avance', label: 'Acompte payé', example: '3 000 FCFA' },
  reste: { key: 'reste', label: 'Reste à payer', example: '4 500 FCFA' },
  date_livraison: { key: 'date_livraison', label: 'Date prévue', example: '30/11/2026' },
  pressing: { key: 'pressing', label: 'Enseigne / Pressing', example: 'Pressing Pro' },
  point_laverie: { key: 'point_laverie', label: 'Point de laverie', example: 'Cotonou Centre' },
  forfait: { key: 'forfait', label: 'Nom du forfait', example: 'Forfait Mensuel 30' },
  prix_forfait: { key: 'prix_forfait', label: 'Prix forfait', example: '15 000 FCFA' },
  articles_deduits: { key: 'articles_deduits', label: 'Vêtements déduits', example: '5' },
  ancien_solde: { key: 'ancien_solde', label: 'Ancien solde vêt.', example: '20' },
  nouveau_solde: { key: 'nouveau_solde', label: 'Nouveau solde vêt.', example: '15' },
  type_remise: { key: 'type_remise', label: 'livrée / récupérée', example: 'livrée' },
  montant_paye: { key: 'montant_paye', label: 'Montant encaissé', example: '4 500 FCFA' },
  solde_dette: { key: 'solde_dette', label: 'Nouveau solde dette', example: '0 FCFA' }
};

export const DEFAULT_WHATSAPP_STEPS = {
  order_created_standard: {
    id: 'order_created_standard',
    order: 1,
    phase: 'creation',
    label: 'Création de commande (Standard)',
    statusBadge: 'Création',
    triggerDescription: "Déclenché à l'enregistrement d'une commande classique (caisse / admin, hors commande livreur).",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'total', 'avance', 'reste', 'date_livraison', 'urgence', 'mode_reglement'],
    template: `Bonjour {prenom} {nom}, votre commande {reference} ({articles}) a bien été enregistrée chez {pressing}.\nTotal: {total}\nAcompte payé: {avance}\nReste à payer: {reste}\nDate de livraison prévue: {date_livraison}\nMerci pour votre confiance !`
  },
  order_created_subscription: {
    id: 'order_created_subscription',
    order: 2,
    phase: 'creation',
    label: 'Création via Abonnement actif',
    statusBadge: 'Création (Forfait)',
    triggerDescription: "Déclenché à l'enregistrement d'une commande réglée avec un forfait d'abonnement existant.",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'forfait', 'articles_deduits', 'ancien_solde', 'nouveau_solde', 'date_livraison'],
    template: `Bonjour {prenom} {nom}, votre commande {reference} ({articles}) a bien été enregistrée chez {pressing} via votre forfait {forfait}.\nArticles déposés: {articles_deduits} vêtements\nSolde précédent: {ancien_solde} vêt.\nNouveau solde restant: {nouveau_solde} vêt.\nDate de livraison prévue: {date_livraison}\nMerci pour votre confiance !`
  },
  order_created_immediate_sub: {
    id: 'order_created_immediate_sub',
    order: 3,
    phase: 'creation',
    label: 'Création avec Souscription immédiate',
    statusBadge: 'Souscription',
    triggerDescription: "Déclenché lorsqu'un client souscrit à un nouveau forfait en même temps que sa commande.",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'forfait', 'prix_forfait', 'articles_deduits', 'nouveau_solde', 'avance', 'reste', 'date_livraison'],
    template: `Bonjour {prenom} {nom}, votre commande {reference} ({articles}) a bien été enregistrée chez {pressing} avec souscription immédiate au forfait {forfait} ({prix_forfait}).\nArticles déposés: {articles_deduits} vêtements\nNouveau solde restant: {nouveau_solde} vêt.\nAcompte payé: {avance}\nReste à payer sur l'abonnement: {reste}\nDate de livraison prévue: {date_livraison}\nMerci pour votre confiance !`
  },
  order_cashier_validated: {
    id: 'order_cashier_validated',
    order: 4,
    phase: 'validation',
    label: 'Validation caisse (Commande livreur)',
    statusBadge: 'en_attente_validation → en_attente',
    triggerDescription: "Premier message envoyé au client lorsqu'une commande créée par un livreur est validée par la caisse.",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'total', 'avance', 'reste', 'date_livraison'],
    template: `Bonjour {prenom} {nom}, votre commande {reference} ({articles}) a bien été validée et enregistrée chez {pressing}.\nTotal: {total}\nAcompte payé: {avance}\nReste à payer: {reste}\nDate de livraison prévue: {date_livraison}\nMerci pour votre confiance !`
  },
  order_ready: {
    id: 'order_ready',
    order: 5,
    phase: 'preparation',
    label: 'Commande prête (Statut Prêt)',
    statusBadge: 'pret',
    triggerDescription: "Déclenché lorsque le traitement en atelier est terminé et que la commande passe au statut « Prêt ».",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'total', 'avance', 'reste'],
    template: `Bonjour {prenom} {nom}, votre commande {reference} est prête chez {pressing} ! Vous pouvez passer la récupérer ou contacter le service client pour la livraison. Merci pour votre confiance !`
  },
  order_ready_delivery: {
    id: 'order_ready_delivery',
    order: 6,
    phase: 'preparation',
    label: 'Prête pour livraison à domicile',
    statusBadge: 'a_livrer',
    triggerDescription: "Déclenché lorsque la commande passe au statut « À livrer » (avant le départ du livreur).",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'total', 'avance', 'reste'],
    template: `Bonjour {prenom} {nom},\n\nBonne nouvelle ! Votre commande {reference} ({articles}) est désormais prête pour la livraison chez {pressing}.\nTotal: {total}\nAvance payée: {avance}\nReste à payer: {reste}\n\nNotre livreur vous contactera très bientôt. Merci pour votre confiance !`
  },
  order_ready_pickup: {
    id: 'order_ready_pickup',
    order: 7,
    phase: 'preparation',
    label: 'Prête pour retrait sur place',
    statusBadge: 'a_recuperer',
    triggerDescription: "Déclenché lorsque la commande passe au statut « À récupérer » en boutique.",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'total', 'avance', 'reste'],
    template: `Bonjour {prenom} {nom},\n\nBonne nouvelle ! Votre commande {reference} ({articles}) est désormais prête et disponible pour retrait sur place chez {pressing}.\nTotal: {total}\nAvance payée: {avance}\nReste à payer: {reste}\n\nVous pouvez passer la récupérer à votre convenance. Merci pour votre confiance !`
  },
  order_delivered: {
    id: 'order_delivered',
    order: 8,
    phase: 'livraison',
    label: 'Commande livrée / récupérée',
    statusBadge: 'restitue',
    triggerDescription: "Déclenché lorsque la commande est remise au client (statut « Restitué / Livré ») sans solde à encaisser.",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'type_remise'],
    template: `Bonjour {prenom} {nom}, votre commande {reference} vous a été {type_remise} avec succès. Merci pour votre confiance et à bientôt chez {pressing} !`
  },
  order_delivered_paid: {
    id: 'order_delivered_paid',
    order: 9,
    phase: 'livraison',
    label: 'Livrée / récupérée avec règlement du solde',
    statusBadge: 'restitue + paiement',
    triggerDescription: "Déclenché à la remise finale lorsque le client règle le solde restant au moment de la livraison ou du retrait.",
    enabled: true,
    availableVars: ['prenom', 'nom', 'reference', 'articles', 'pressing', 'type_remise', 'montant_paye'],
    template: `Bonjour {prenom} {nom}, nous confirmons le règlement du solde de {montant_paye}. Votre commande {reference} vous a été {type_remise} avec succès. Merci pour votre confiance et à bientôt chez {pressing} !`
  },
  debt_payment: {
    id: 'debt_payment',
    order: 10,
    phase: 'paiement',
    label: 'Règlement de dette client',
    statusBadge: 'CRM Dette',
    triggerDescription: "Déclenché lorsqu'un règlement de dette est enregistré depuis la fiche client CRM.",
    enabled: true,
    availableVars: ['prenom', 'nom', 'pressing', 'montant_paye', 'solde_dette'],
    template: `Bonjour {prenom} {nom}, nous confirmons le paiement de {montant_paye} pour le règlement de votre dette chez {pressing}.\nVotre nouveau solde débiteur est de {solde_dette}.\nMerci et à bientôt chez {pressing} !`
  }
};

export const DEFAULT_WHATSAPP_CONFIG = {
  enabled: true,
  brandName: 'Pressing Pro',
  defaultIndicatif: '229',
  includeStoreName: true,
  autoOpenOnCreate: true,
  autoOpenOnStatusChange: true,
  steps: DEFAULT_WHATSAPP_STEPS
};

export function getWhatsAppConfig(settings) {
  const saved = settings?.whatsapp_config || {};
  const savedSteps = saved.steps || {};
  const mergedSteps = {};

  Object.keys(DEFAULT_WHATSAPP_STEPS).forEach((key) => {
    const def = DEFAULT_WHATSAPP_STEPS[key];
    const custom = savedSteps[key] || {};
    mergedSteps[key] = {
      ...def,
      enabled: custom.enabled !== undefined ? !!custom.enabled : def.enabled,
      template: typeof custom.template === 'string' && custom.template.trim() !== '' ? custom.template : def.template
    };
  });

  return {
    enabled: saved.enabled !== undefined ? !!saved.enabled : DEFAULT_WHATSAPP_CONFIG.enabled,
    brandName: (saved.brandName && String(saved.brandName).trim()) || DEFAULT_WHATSAPP_CONFIG.brandName,
    defaultIndicatif: (saved.defaultIndicatif && String(saved.defaultIndicatif).replace(/\D/g, '')) || DEFAULT_WHATSAPP_CONFIG.defaultIndicatif,
    includeStoreName: saved.includeStoreName !== undefined ? !!saved.includeStoreName : DEFAULT_WHATSAPP_CONFIG.includeStoreName,
    autoOpenOnCreate: saved.autoOpenOnCreate !== undefined ? !!saved.autoOpenOnCreate : DEFAULT_WHATSAPP_CONFIG.autoOpenOnCreate,
    autoOpenOnStatusChange: saved.autoOpenOnStatusChange !== undefined ? !!saved.autoOpenOnStatusChange : DEFAULT_WHATSAPP_CONFIG.autoOpenOnStatusChange,
    steps: mergedSteps
  };
}

export function formatPhoneForWhatsApp(phoneStr, indicatif = '229') {
  if (!phoneStr) return '';
  const cleanIndicatif = String(indicatif || '229').replace(/\D/g, '') || '229';
  let cleaned = String(phoneStr).replace(/\D/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('0') && cleanIndicatif !== '229') {
    cleaned = cleaned.substring(1);
  }
  if (cleaned.startsWith(cleanIndicatif) && cleaned.length > cleanIndicatif.length + 5) {
    return cleaned;
  }
  return cleanIndicatif + cleaned;
}

export function renderWhatsAppTemplate(template, variables = {}) {
  if (!template) return '';
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    if (variables[key] !== undefined && variables[key] !== null) {
      return String(variables[key]);
    }
    return match;
  });
}

function formatFcfa(val) {
  return `${Math.round(Number(val) || 0).toLocaleString('fr-FR')} FCFA`;
}

function formatDateFr(dateStr) {
  if (!dateStr) return 'N/A';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'N/A';
  return d.toLocaleDateString('fr-FR');
}

export function buildOrderWhatsAppMessage(stepId, {
  order = null,
  customer = null,
  storeName = '',
  paidAmount = 0,
  debtPaymentAmount = 0,
  settings = null
} = {}) {
  const config = getWhatsAppConfig(settings);
  if (!config.enabled) return null;

  const isCreationStep = ['order_created_standard', 'order_created_subscription', 'order_created_immediate_sub', 'order_cashier_validated'].includes(stepId);
  const isStatusStep = ['order_ready', 'order_ready_delivery', 'order_ready_pickup', 'order_delivered', 'order_delivered_paid'].includes(stepId);

  if (isCreationStep && !config.autoOpenOnCreate) return null;
  if (isStatusStep && !config.autoOpenOnStatusChange) return null;

  const step = config.steps[stepId];
  if (!step || !step.enabled) return null;

  const pressingLabel = config.includeStoreName && storeName
    ? `${config.brandName} (${storeName})`
    : config.brandName;

  const totalVal = Number(order?.prix_total ?? order?.total ?? 0);
  const avanceVal = Number(order?.avance_payee ?? order?.avance ?? 0);
  const remainingVal = Math.max(0, totalVal - avanceVal);
  const det = order?.subscription_details || {};
  const isDelivery = det?.type_livraison === 'livraison' || order?.mode_reglement === 'livraison' || !!order?.livraison_domicile || !!order?.with_delivery;

  const vars = {
    prenom: customer?.prenom || '',
    nom: customer?.nom || '',
    client: `${customer?.prenom || ''} ${customer?.nom || ''}`.trim() || 'Client',
    reference: order?.identifiant_unique_marquage || order?.id || '',
    articles: order?.type_article || 'Articles divers',
    urgence: order?.niveau_urgence || 'Normal',
    mode_reglement: order?.mode_reglement || 'Espèces',
    total: formatFcfa(totalVal),
    avance: formatFcfa(avanceVal),
    reste: formatFcfa(remainingVal),
    date_livraison: formatDateFr(order?.due_date),
    pressing: pressingLabel,
    point_laverie: storeName || config.brandName,
    forfait: det?.immediate_subscription?.name || det?.name || '',
    prix_forfait: formatFcfa(det?.immediate_subscription?.prix || 0),
    articles_deduits: det?.clothes_deducted ?? 0,
    ancien_solde: det?.previous_balance ?? 0,
    nouveau_solde: det?.new_balance ?? 0,
    type_remise: isDelivery ? 'livrée' : 'récupérée',
    montant_paye: formatFcfa(paidAmount || debtPaymentAmount || 0),
    solde_dette: formatFcfa(customer?.solde_dette ?? 0)
  };

  const text = renderWhatsAppTemplate(step.template, vars);
  const phone = customer?.telephone || '';
  const indicatif = customer?.indicatif || config.defaultIndicatif || '229';
  const formattedPhone = formatPhoneForWhatsApp(phone, indicatif);

  return {
    text,
    phone,
    indicatif,
    formattedPhone,
    url: formattedPhone ? `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}` : ''
  };
}

export function triggerOrderWhatsApp(stepId, params = {}) {
  const payload = buildOrderWhatsAppMessage(stepId, params);
  if (!payload || !payload.url) return false;
  if (typeof window !== 'undefined') {
    window.open(payload.url, '_blank');
  }
  return true;
}
