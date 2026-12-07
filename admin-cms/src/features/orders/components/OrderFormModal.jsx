import { Check, Plus, Search, Smartphone, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import MomoOperatorSelector from '../../../components/MomoOperatorSelector';
import SubscriptionPaymentModal from '../../../components/SubscriptionPaymentModal';
import StatefulButton from '../../../components/ui/StatefulButton';
import { db } from '../../../services/db';
import { triggerOrderWhatsApp } from '../../../utils/whatsappTemplates';

const ModalPortal = ({ children }) => {
  if (typeof document === 'undefined') return children;
  return createPortal(children, document.body);
};

export default function OrderFormModal({ visible, onClose, onShowSuccess, refreshAdminData }) {
  if (!visible) return null;

  const customers = db.getCustomers() || [];
  const catalog = db.getCatalog() || [];

  // Mode Commande state matching mobile app OrderFormModal.js 1:1
  const [orderClient, setOrderClient] = useState('');
  const [selectedOrderStoreId, setSelectedOrderStoreId] = useState(() => {
    const sid = db.getSelectedStoreId();
    if (sid && sid !== 'all' && sid !== 'GLOBAL') return sid;
    return '';
  });
  const [selectedArticles, setSelectedArticles] = useState([]); // [{ id, article, service, price, quantity }]
  const [orderAvance, setOrderAvance] = useState('0');
  const [orderPaymentMethod, setOrderPaymentMethod] = useState('Espèce');
  const [orderDiscount, setOrderDiscount] = useState('0');
  const [orderUrgency, setOrderUrgency] = useState('Normal');
  const [expandedArticles, setExpandedArticles] = useState([]);
  const [editQtys, setEditQtys] = useState({});
  const [clothingSearchQuery, setClothingSearchQuery] = useState('');
  const [momoRefNumber, setMomoRefNumber] = useState('');
  const [momoRefError, setMomoRefError] = useState('');
  const [momoOperator, setMomoOperator] = useState('MTN');

  const [payWithSubscription, setPayWithSubscription] = useState(false);
  const [subscribePlanId, setSubscribePlanId] = useState('');
  const [excessMode, setExcessMode] = useState('cash'); // 'cash' | 'new_subscription'
  const [excessPlanId, setExcessPlanId] = useState('');
  const [settledPrevSub, setSettledPrevSub] = useState(null);
  const [pendingSubPaymentPlan, setPendingSubPaymentPlan] = useState(null);
  const [isSubscribingInline, setIsSubscribingInline] = useState(false);
  const [withDelivery, setWithDelivery] = useState(false);
  const [deliveryType, setDeliveryType] = useState('paid'); // 'paid' | 'free'
  const [withPickup, setWithPickup] = useState(false);

  const activeCustomer = orderClient ? customers.find(c => c.id === orderClient) : null;
  const isSubscriptionMode = (!!payWithSubscription || !!subscribePlanId) && activeCustomer && (!!activeCustomer.active_subscription || !!subscribePlanId);

  useEffect(() => {
    if (isSubscriptionMode) {
      setOrderAvance('0');
      setOrderDiscount('0');
      setOrderUrgency('Normal');
    }
  }, [isSubscriptionMode]);

  useEffect(() => {
    const isSubValid = activeCustomer?.active_subscription &&
      activeCustomer.active_subscription.remaining_clothes > 0 &&
      (!activeCustomer.active_subscription.expires_at || new Date(activeCustomer.active_subscription.expires_at) > new Date());

    if (isSubValid) {
      setPayWithSubscription(true);
    } else {
      setPayWithSubscription(false);
    }
    setSubscribePlanId('');
  }, [orderClient, activeCustomer]);

  const resetForm = () => {
    setOrderClient('');
    const sid = db.getSelectedStoreId();
    setSelectedOrderStoreId(sid && sid !== 'all' && sid !== 'GLOBAL' ? sid : '');
    setSelectedArticles([]);
    setOrderAvance('0');
    setOrderPaymentMethod('Espèce');
    setOrderDiscount('0');
    setOrderUrgency('Normal');
    setExpandedArticles([]);
    setPayWithSubscription(false);
    setSubscribePlanId('');
    setExcessMode('cash');
    setExcessPlanId('');
    setSettledPrevSub(null);
    setWithDelivery(false);
    setDeliveryType('paid');
    setWithPickup(false);
    setClothingSearchQuery('');
    setMomoRefNumber('');
    setMomoRefError('');
    setMomoOperator('MTN');
  };

  const handleCancelOrder = () => {
    const hasData = !!orderClient || selectedArticles.length > 0 || parseFloat(orderAvance) > 0 || parseInt(orderDiscount) > 0 || !!subscribePlanId;
    if (hasData) {
      if (window.confirm("Voulez-vous vraiment annuler la création de cette commande ? Toutes les informations saisies seront réinitialisées.")) {
        resetForm();
        onClose();
      }
    } else {
      resetForm();
      onClose();
    }
  };

  const formatPrice = (price) => {
    if (price === undefined || price === null) return '0 FCFA';
    return `${price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} FCFA`;
  };

  const getTotalClothesCount = () => {
    return selectedArticles.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  };

  const addArticleToOrder = (item) => {
    const existingIndex = selectedArticles.findIndex(a => a.id === item.id);
    if (existingIndex > -1) {
      const updated = [...selectedArticles];
      updated[existingIndex].quantity += 1;
      setSelectedArticles(updated);
    } else {
      setSelectedArticles([...selectedArticles, {
        id: item.id,
        article: item.article,
        service: item.service,
        price: item.prix,
        quantity: 1
      }]);
    }
  };

  const removeArticleFromOrder = (itemId) => {
    const existingIndex = selectedArticles.findIndex(a => a.id === itemId);
    if (existingIndex > -1) {
      const updated = [...selectedArticles];
      if (updated[existingIndex].quantity > 1) {
        updated[existingIndex].quantity -= 1;
        setSelectedArticles(updated);
      } else {
        setSelectedArticles(selectedArticles.filter(a => a.id !== itemId));
      }
    }
  };

  const setArticleQuantity = (item, qtyStr) => {
    const quantity = parseInt(qtyStr, 10);
    if (isNaN(quantity) || quantity < 0) return;

    if (quantity === 0) {
      setSelectedArticles(prev => prev.filter(a => a.id !== item.id));
      return;
    }

    setSelectedArticles(prev => {
      const existingIndex = prev.findIndex(a => a.id === item.id);
      if (existingIndex > -1) {
        const updated = [...prev];
        updated[existingIndex].quantity = quantity;
        return updated;
      }
      return [...prev, {
        id: item.id,
        article: item.article,
        service: item.service,
        price: item.prix,
        quantity: quantity
      }];
    });
  };

  const isArticleExpanded = (articleName, items) => {
    if (expandedArticles.includes(articleName)) return true;
    return items.some(item => selectedArticles.some(cart => cart.id === item.id));
  };

  const toggleExpandArticle = (articleName) => {
    if (expandedArticles.includes(articleName)) {
      setExpandedArticles(expandedArticles.filter(a => a !== articleName));
    } else {
      setExpandedArticles([...expandedArticles, articleName]);
    }
  };

  const handleCreateOrder = async () => {
    if (!selectedOrderStoreId || selectedOrderStoreId === 'all' || selectedOrderStoreId === 'GLOBAL') {
      alert("Veuillez sélectionner un point de laverie valide. La sélection d'un point de laverie non global est obligatoire pour créer une commande.");
      return;
    }
    if (!orderClient) {
      alert("Veuillez sélectionner le client.");
      return;
    }
    if (selectedArticles.length === 0) {
      alert("Veuillez ajouter au moins un vêtement.");
      return;
    }

    const remainingSubClothes = Number(activeCustomer?.active_subscription?.remaining_clothes || 0);
    const totalClothes = getTotalClothesCount();
    const effectiveClothesAgainstActive = settledPrevSub
      ? Math.max(0, totalClothes - Number(settledPrevSub.covered_clothes || 0))
      : totalClothes;
    const isPayingWithExistingSub = !!payWithSubscription && !subscribePlanId && !!activeCustomer?.active_subscription;
    const hasSubExcess = isPayingWithExistingSub && effectiveClothesAgainstActive > remainingSubClothes;
    const excessClothesCount = hasSubExcess ? (effectiveClothesAgainstActive - remainingSubClothes) : 0;

    const calculateExcessAmount = () => {
      if (!hasSubExcess) return 0;
      let toSkip = remainingSubClothes;
      let sum = 0;
      for (const item of selectedArticles) {
        const qty = Number(item.quantity || 0);
        const unitPrice = Number(item.price || 0);
        if (qty <= 0) continue;
        if (toSkip >= qty) {
          toSkip -= qty;
        } else {
          const uncoveredQty = qty - toSkip;
          toSkip = 0;
          sum += uncoveredQty * unitPrice;
        }
      }
      if (orderUrgency === 'Express') {
        const expressMarkupItem = catalog.find(c => c.id === 'setting_express_markup');
        const expressMarkup = expressMarkupItem ? Number(expressMarkupItem.prix) : 50;
        sum = Math.round(sum * (1 + expressMarkup / 100));
      }
      return sum;
    };
    const excessAmount = calculateExcessAmount();

    if (orderPaymentMethod === 'abonnement' && !activeCustomer?.active_subscription && !subscribePlanId) {
      alert("Ce client ne possède pas d'abonnement actif. Veuillez d'abord lui souscrire et régler un forfait d'abonnement ou changer de mode de règlement.");
      return;
    }
    if (isPayingWithExistingSub && (remainingSubClothes <= 0 || activeCustomer?.active_subscription?.statut === 'epuise')) {
      alert("Cet abonnement est épuisé (0 vêtement restant). Veuillez souscrire un nouvel abonnement ou changer de mode de règlement.");
      return;
    }
    if (subscribePlanId && activeCustomer && (!activeCustomer.active_subscription || Number(activeCustomer.active_subscription.remaining_clothes || 0) <= 0 || activeCustomer.active_subscription.statut === 'epuise')) {
      const planToPay = catalog.find(c => c.id === subscribePlanId && (c.categorie === 'abonnement' || c.service === 'abonnement'));
      if (planToPay) {
        setPendingSubPaymentPlan(planToPay);
        return;
      }
    }
    if (hasSubExcess && excessMode === 'new_subscription') {
      const planToPay = excessPlanId ? catalog.find(c => c.id === excessPlanId && (c.categorie === 'abonnement' || c.service === 'abonnement')) : null;
      if (planToPay) {
        setPendingSubPaymentPlan(planToPay);
        return;
      }
      alert(`Solde d'abonnement insuffisant (${remainingSubClothes} vêt. restants pour ${totalClothes} demandés). Veuillez sélectionner et souscrire un nouvel abonnement pour couvrir l'excès, ou choisir "Espèces / Facture".`);
      return;
    }

    const currentTotal = selectedArticles.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    // orderDiscount is treated as a FCFA amount in the admin form
    const discountAmount = Math.min(Math.max(Number(orderDiscount) || 0, 0), currentTotal);
    const discountPercent = currentTotal > 0 && discountAmount > 0 ? Math.round((discountAmount / currentTotal) * 100) : 0;
    const netTotal = currentTotal - discountAmount;

    const isSubscriptionActive = (!!payWithSubscription || !!subscribePlanId) && activeCustomer && (!!activeCustomer.active_subscription || !!subscribePlanId);
    const isImmediateSub = !!subscribePlanId;

    const finalModeReglement = isSubscriptionActive
      ? (isImmediateSub ? orderPaymentMethod : (hasSubExcess && excessMode === 'cash' ? 'abonnement' : 'abonnement'))
      : orderPaymentMethod;
    const finalAvance = (isSubscriptionActive && !isImmediateSub && !(hasSubExcess && excessMode === 'cash'))
      ? 0
      : (parseFloat(orderAvance) || 0);

    if (finalModeReglement === 'Mobile Money') {
      const ref = momoRefNumber.trim();
      if (!ref) {
        setMomoRefError("Numéro de référence Mobile Money requis.");
        alert("Confirmation Mobile Money requise : Veuillez saisir le numéro de référence de la transaction Mobile Money avant de valider la création de la commande.");
        return;
      }
      if (!/^\d{8,15}$/.test(ref)) {
        setMomoRefError("Le numéro de référence doit contenir entre 8 et 15 chiffres.");
        return;
      }
    }

    try {
      const currentUser = db.getCurrentUser();
      const selectedImmediatePlan = isImmediateSub ? catalog.find(c => c.id === subscribePlanId) : null;
      const hasFreeDeliverySub = isSubscriptionActive && (isImmediateSub ? !!selectedImmediatePlan?.livraison_gratuite : db.isCustomerFreeDeliverySubscription(activeCustomer));
      const isFreeDelivery = withDelivery && (hasFreeDeliverySub || deliveryType === 'free');
      const deliveryCalc = (withDelivery && !isFreeDelivery)
        ? db.calculateDeliveryFee(selectedOrderStoreId || 'store_central', activeCustomer?.coordonnees_livraison, activeCustomer?.latitude, activeCustomer?.longitude)
        : { fee: 0, distanceKm: 0, zoneLabel: 'N/A' };
      const deliveryFee = (withDelivery && !isFreeDelivery) ? (deliveryCalc.fee || 0) : 0;

      const pickupCalc = withPickup
        ? db.calculatePickupFee(selectedOrderStoreId || 'store_central', activeCustomer?.coordonnees_livraison, activeCustomer?.latitude, activeCustomer?.longitude)
        : { fee: 0, distanceKm: 0, zoneLabel: 'N/A' };
      const pickupFee = withPickup ? (pickupCalc.fee || 0) : 0;

      const excessBaseTotal = (hasSubExcess && excessMode === 'cash') ? Math.max(0, excessAmount - discountAmount) : 0;
      const finalNetTotal = (isSubscriptionActive && !isImmediateSub)
        ? (excessBaseTotal + deliveryFee + pickupFee)
        : (netTotal + deliveryFee + pickupFee);

      const newOrder = {
        customer_id: orderClient,
        store_id: selectedOrderStoreId,
        articles: selectedArticles.map(a => ({
          article: a.article,
          service: a.service,
          quantite: a.quantity,
          prix: a.price
        })),
        items: selectedArticles.map(a => ({
          article: a.article,
          service: a.service,
          quantite: a.quantity,
          prix: a.price
        })),
        total: finalNetTotal,
        prix_total: finalNetTotal,
        prix_base_avant_remise: currentTotal,
        frais_livraison: deliveryFee,
        livraison_domicile: withDelivery,
        with_delivery: withDelivery,
        livraison_gratuite: isFreeDelivery,
        frais_recuperation: pickupFee,
        with_pickup: withPickup,
        distance_km: Math.max(deliveryCalc.distanceKm || 0, pickupCalc.distanceKm || 0),
        avance: finalAvance,
        avance_payee: finalAvance,
        statut: 'attente',
        mode_paiement: finalModeReglement,
        mode_reglement: finalModeReglement,
        niveau_urgence: orderUrgency,
        remise_pourcentage: discountPercent,
        remise_montant: discountAmount,
        created_by_id: currentUser ? currentUser.id : 'u1',
        pay_with_subscription: !!payWithSubscription,
        is_subscription_order: !!isSubscriptionActive,
        subscribe_plan_id: subscribePlanId,
        ...(settledPrevSub ? {
          previous_sub_exhausted: settledPrevSub
        } : {}),
        ...(hasSubExcess && excessMode === 'cash' ? {
          excess_mode: 'cash',
          excess_clothes: excessClothesCount,
          excess_amount: excessAmount
        } : {}),
        reference_paiement: finalModeReglement === 'Mobile Money' ? momoRefNumber.trim() : null,
        operateur_momo: finalModeReglement === 'Mobile Money' ? momoOperator : null
      };

      const created = await db.createOrder(newOrder);

      // Notification WhatsApp automatique à la création de la commande (sauf si initiée par un livreur)
      const isLivreur = created?.cree_par_livreur || newOrder.cree_par_livreur;
      const targetCustomer = activeCustomer || (db.getCustomers ? db.getCustomers().find(c => c.id === orderClient) : null);
      if (!isLivreur && targetCustomer && targetCustomer.telephone) {
        const targetOrder = created || newOrder;
        const stepId = (targetOrder.is_subscription_order && targetOrder.subscription_details)
          ? (targetOrder.subscription_details.immediate_subscription ? 'order_created_immediate_sub' : 'order_created_subscription')
          : 'order_created_standard';
        const storesList = db.getStores ? db.getStores() : [];
        const storeName = storesList.find(s => s.id === targetOrder.store_id)?.nom || '';
        triggerOrderWhatsApp(stepId, {
          order: {
            ...targetOrder,
            identifiant_unique_marquage: targetOrder.identifiant_unique_marquage || targetOrder.id || '1',
            type_article: targetOrder.type_article || (selectedArticles.map(a => `${a.quantity}x ${a.article}`).join(', ')) || 'Articles divers',
            prix_total: targetOrder.prix_total !== undefined ? targetOrder.prix_total : (targetOrder.total || finalNetTotal || 0),
            avance_payee: targetOrder.avance_payee !== undefined ? targetOrder.avance_payee : (targetOrder.avance || finalAvance || 0)
          },
          customer: targetCustomer,
          storeName,
          settings: db.getSettings ? db.getSettings() : {}
        });
      }

      if (refreshAdminData) refreshAdminData();
      resetForm();
      onClose();

      if (onShowSuccess) onShowSuccess("Commande créée avec succès !");
      else alert("Commande créée avec succès !");
    } catch (e) {
      alert(e.message || "Impossible de créer la commande.");
    }
  };

  return (
    <ModalPortal>
      <div className="modal-backdrop" onClick={handleCancelOrder}>
        <div
          className="card modal-dialog-card"
          onClick={(e) => e.stopPropagation()}
          style={{
            width: '100%',
            maxWidth: '700px',
            maxHeight: '90vh',
            background: 'var(--bg-card, #ffffff)',
            padding: '24px 28px',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            borderRadius: '24px'
          }}
        >
          {/* Header matching compactModalHeader */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)', margin: 0, fontFamily: 'inherit' }}>
              Nouvelle Commande
            </h3>
            <button
              type="button"
              onClick={handleCancelOrder}
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center', color: 'var(--text-muted)' }}
            >
              <X size={20} color="var(--text-muted)" />
            </button>
          </div>

          {/* Scroll Content Container matching compactModalScroll */}
          <div style={{ overflowY: 'auto', flex: 1, paddingRight: '4px', display: 'flex', flexDirection: 'column' }}>

            {/* Sélection du point de laverie */}
            <div style={{ zIndex: 35, position: 'relative' }}>
              <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)', marginTop: '4px', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                Point de Laverie d'Enregistrement
              </label>
              <select
                style={{
                  width: '100%',
                  height: '48px',
                  backgroundColor: 'var(--bg-app)',
                  border: '1px solid var(--primary)',
                  borderRadius: '14px',
                  padding: '0 16px',
                  fontSize: '14px',
                  color: 'var(--text-primary)',
                  fontWeight: 600,
                  marginBottom: '12px',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
                value={selectedOrderStoreId}
                onChange={(e) => setSelectedOrderStoreId(e.target.value)}
                required
              >
                <option value="" disabled>-- Sélectionner obligatoirement un point de laverie --</option>
                {(db.getStores() || []).filter(s => s && s.id !== 'all' && s.code !== 'GLOBAL').map(s => (
                  <option key={s.id} value={s.id}>
                    {s.nom} ({s.code})
                  </option>
                ))}
              </select>
            </div>

            {/* Sélection du client */}
            <div style={{ zIndex: 30, position: 'relative' }}>
              <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', marginTop: '4px', marginBottom: '6px', display: 'block' }}>
                Client
              </label>
              <select
                style={{
                  width: '100%',
                  height: '48px',
                  backgroundColor: 'var(--bg-app)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '14px',
                  padding: '0 16px',
                  fontSize: '14px',
                  color: 'var(--text-primary)',
                  fontWeight: 500,
                  marginBottom: '12px',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
                value={orderClient}
                onChange={(e) => setOrderClient(e.target.value)}
              >
                <option value="">Sélectionner le client</option>
                {customers.map(c => (
                  <option key={c.id} value={c.id}>{c.prenom} {c.nom} ({c.telephone})</option>
                ))}
              </select>
            </div>

            {/* Zone d'abonnement dynamique matching subCard */}
            {activeCustomer && (
              <div style={{ marginTop: '4px', marginBottom: '8px', zIndex: 10 }}>
                {activeCustomer.active_subscription && Number(activeCustomer.active_subscription.remaining_clothes || 0) > 0 && activeCustomer.active_subscription.statut !== 'epuise' ? (
                  <div style={{
                    backgroundColor: 'rgba(0, 44, 247, 0.04)',
                    border: '1.5px solid rgba(0, 44, 247, 0.1)',
                    borderRadius: '16px',
                    padding: '12px'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <label
                        onClick={() => {
                          if (!subscribePlanId) setPayWithSubscription(!payWithSubscription);
                        }}
                        style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: subscribePlanId ? 'not-allowed' : 'pointer' }}
                      >
                        <div style={{
                          width: '20px',
                          height: '20px',
                          borderRadius: '6px',
                          border: '1.5px solid #002cf7',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: payWithSubscription ? '#002cf7' : '#ffffff',
                          color: '#ffffff',
                          fontSize: '12px',
                          fontWeight: 'bold'
                        }}>
                          {payWithSubscription && <Check size={11} strokeWidth={2.5} />}
                        </div>
                        <span style={{ fontSize: '13px', fontWeight: 700, color: subscribePlanId ? '#a1a1aa' : '#002cf7' }}>
                          Régler avec l'abonnement
                        </span>
                      </label>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#09090b' }}>
                        ({activeCustomer.active_subscription.remaining_clothes} vêt. restants)
                      </span>
                    </div>

                    {/* Alerte si solde insuffisant + Option règlement de l'excès */}
                    {payWithSubscription && !subscribePlanId && getTotalClothesCount() > activeCustomer.active_subscription.remaining_clothes && (() => {
                      const rem = Number(activeCustomer.active_subscription.remaining_clothes || 0);
                      const totalReq = getTotalClothesCount();
                      const excCount = Math.max(0, totalReq - rem);
                      let toSkip = rem;
                      let excAmt = 0;
                      for (const item of selectedArticles) {
                        const qty = Number(item.quantity || 0);
                        const unitPrice = Number(item.price || 0);
                        if (qty <= 0) continue;
                        if (toSkip >= qty) { toSkip -= qty; }
                        else { excAmt += (qty - toSkip) * unitPrice; toSkip = 0; }
                      }
                      if (orderUrgency === 'Express') {
                        const mk = catalog.find(c => c.id === 'setting_express_markup');
                        excAmt = Math.round(excAmt * (1 + (mk ? Number(mk.prix) : 50) / 100));
                      }
                      const availablePlans = catalog.filter(c => (c.categorie === 'abonnement' || c.service === 'abonnement') && c.is_active !== false && c.statut !== 'inactif');
                      return (
                        <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <div style={{
                            backgroundColor: '#fff1f2',
                            padding: '8px 10px',
                            borderRadius: '8px',
                            border: '1px solid #ffe4e6',
                            color: '#ef4444',
                            fontSize: '11.5px',
                            fontWeight: 700
                          }}>
                            Solde insuffisant : {totalReq} vêt. demandés pour {rem} restant(s) — Excès de +{excCount} vêt. ({formatPrice(excAmt)})
                          </div>

                          <div style={{
                            backgroundColor: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: '12px',
                            padding: '10px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px'
                          }}>
                            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#1e293b' }}>
                              Règlement de l'excès (+{excCount} vêt.) :
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                              <button
                                type="button"
                                onClick={() => {
                                  setExcessMode('cash');
                                  setExcessPlanId('');
                                }}
                                style={{
                                  padding: '8px 10px',
                                  borderRadius: '10px',
                                  border: `1.5px solid ${excessMode === 'cash' ? '#2563eb' : '#e2e8f0'}`,
                                  backgroundColor: excessMode === 'cash' ? 'rgba(37, 99, 235, 0.1)' : '#f8fafc',
                                  color: excessMode === 'cash' ? '#2563eb' : '#475569',
                                  fontWeight: 700,
                                  fontSize: '12px',
                                  cursor: 'pointer'
                                }}
                              >
                                Espèces / Facture ({formatPrice(excAmt)})
                              </button>
                              <button
                                type="button"
                                onClick={() => setExcessMode('new_subscription')}
                                style={{
                                  padding: '8px 10px',
                                  borderRadius: '10px',
                                  border: `1.5px solid ${excessMode === 'new_subscription' ? '#7c3aed' : '#e2e8f0'}`,
                                  backgroundColor: excessMode === 'new_subscription' ? 'rgba(124, 58, 237, 0.1)' : '#f8fafc',
                                  color: excessMode === 'new_subscription' ? '#7c3aed' : '#475569',
                                  fontWeight: 700,
                                  fontSize: '12px',
                                  cursor: 'pointer'
                                }}
                              >
                                Nouvel abonnement
                              </button>
                            </div>

                            {excessMode === 'new_subscription' && (
                              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '2px' }}>
                                <select
                                  style={{
                                    flex: 1,
                                    height: '40px',
                                    backgroundColor: '#f8fafc',
                                    border: '1.5px solid #cbd5e1',
                                    borderRadius: '10px',
                                    padding: '0 10px',
                                    fontSize: '12.5px',
                                    color: '#09090b',
                                    fontWeight: 500,
                                    outline: 'none'
                                  }}
                                  value={excessPlanId}
                                  onChange={(e) => setExcessPlanId(e.target.value)}
                                >
                                  <option value="">-- Choisir un nouvel abonnement --</option>
                                  {availablePlans.map(p => (
                                    <option key={p.id} value={p.id}>
                                      {p.article} ({p.nombre_vetements || 25} vêt. · {p.prix.toLocaleString('fr-FR')} F)
                                    </option>
                                  ))}
                                </select>
                                {excessPlanId && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const planToPay = availablePlans.find(c => c.id === excessPlanId);
                                      if (planToPay) setPendingSubPaymentPlan(planToPay);
                                    }}
                                    style={{
                                      height: '40px',
                                      padding: '0 14px',
                                      borderRadius: '10px',
                                      backgroundColor: '#7c3aed',
                                      color: '#ffffff',
                                      border: 'none',
                                      fontSize: '12px',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      whiteSpace: 'nowrap'
                                    }}
                                  >
                                    Souscrire & Activer
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div style={{
                    backgroundColor: 'rgba(0, 44, 247, 0.04)',
                    border: '1.5px solid rgba(0, 44, 247, 0.1)',
                    borderRadius: '16px',
                    padding: '12px'
                  }}>
                    <label style={{ fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px', display: 'block' }}>
                      {activeCustomer.active_subscription
                        ? 'Abonnement épuisé (0 vêt. restant) — Souscrire un nouvel abonnement :'
                        : 'Souscrire immédiatement à un abonnement (paiement requis avant commande) :'}
                    </label>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <select
                        style={{
                          flex: 1,
                          height: '42px',
                          backgroundColor: '#ffffff',
                          border: '1.5px solid #e2e8f0',
                          borderRadius: '12px',
                          padding: '0 12px',
                          fontSize: '13px',
                          color: '#09090b',
                          fontWeight: 500,
                          outline: 'none'
                        }}
                        value={subscribePlanId}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSubscribePlanId(val);
                          if (val) {
                            setPayWithSubscription(true);
                            setOrderPaymentMethod('abonnement');
                            setOrderAvance('0');
                            setOrderDiscount('0');
                            setOrderUrgency('Normal');
                          } else {
                            setPayWithSubscription(false);
                          }
                        }}
                      >
                        <option value="">-- Pas d'abonnement --</option>
                        {catalog.filter(c => (c.categorie === 'abonnement' || c.service === 'abonnement') && c.is_active !== false && c.statut !== 'inactif').map(p => (
                          <option key={p.id} value={p.id}>{p.article} ({p.prix.toLocaleString('fr-FR')} F)</option>
                        ))}
                      </select>
                      {subscribePlanId && (
                        <button
                          type="button"
                          onClick={() => {
                            const planToPay = catalog.find(c => c.id === subscribePlanId);
                            if (planToPay) setPendingSubPaymentPlan(planToPay);
                          }}
                          style={{
                            height: '42px',
                            padding: '0 14px',
                            borderRadius: '12px',
                            backgroundColor: '#0000FF',
                            color: '#ffffff',
                            border: 'none',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          Régler & Activer
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Choisir les vêtements avec barre de recherche & hauteur optimale */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', marginBottom: '6px' }}>
              <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', display: 'block' }}>
                Choisir les vêtements
              </label>
              {getTotalClothesCount() > 0 && (
                <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--primary)', backgroundColor: 'var(--primary-light)', padding: '2px 8px', borderRadius: '12px' }}>
                  {getTotalClothesCount()} vêt. sélectionné(s)
                </span>
              )}
            </div>

            <div style={{ position: 'relative', marginBottom: '10px' }}>
              <Search
                size={16}
                color="var(--text-muted)"
                style={{
                  position: 'absolute',
                  left: '12px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  pointerEvents: 'none'
                }}
              />
              <input
                type="text"
                placeholder="Rechercher un vêtement (ex: Chemise, Robe, Pantalon...)"
                value={clothingSearchQuery}
                onChange={(e) => setClothingSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  height: '42px',
                  backgroundColor: 'var(--bg-app)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '12px',
                  paddingLeft: '38px',
                  paddingRight: '14px',
                  fontSize: '13px',
                  color: 'var(--text-primary)',
                  fontWeight: 500,
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />
            </div>

            <div style={{
              height: '310px',
              minHeight: '250px',
              maxHeight: '360px',
              borderRadius: '16px',
              overflowY: 'auto',
              marginBottom: '14px',
              backgroundColor: 'var(--bg-app)',
              border: '1px solid var(--border-color)',
              padding: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              boxSizing: 'border-box'
            }}>
              {(() => {
                const rawArticles = [...new Set(catalog
                  .filter(c =>
                    c.article &&
                    c.categorie !== 'system_setting' &&
                    c.service !== 'system' &&
                    c.categorie !== 'abonnement' &&
                    c.service !== 'abonnement' &&
                    !c.id?.startsWith('setting_') &&
                    c.is_active !== false &&
                    (c.service === 'lavage_simple' || c.service === 'repassage' || c.service === 'traitement')
                  )
                  .map(c => c.article.trim())
                )];

                const uniqueArticles = rawArticles.filter(art =>
                  art.toLowerCase().includes(clothingSearchQuery.trim().toLowerCase())
                );

                if (uniqueArticles.length === 0) {
                  return (
                    <div style={{ fontSize: '13px', color: '#64748b', textAlign: 'center', margin: '20px 0' }}>
                      {clothingSearchQuery ? "Aucun vêtement trouvé pour cette recherche" : "Aucun article disponible"}
                    </div>
                  );
                }

                return uniqueArticles.map(articleName => {
                  // Seuls Traitement (lavage_simple) et Repassage sont affichés
                  const ALLOWED_SERVICES = ['lavage_simple', 'traitement', 'repassage'];
                  const rawItems = catalog.filter(c =>
                    c.article &&
                    c.article.trim().toLowerCase() === articleName.toLowerCase() &&
                    c.categorie !== 'system_setting' &&
                    c.service !== 'system' &&
                    c.categorie !== 'abonnement' &&
                    c.service !== 'abonnement' &&
                    !c.id?.startsWith('setting_') &&
                    c.is_active !== false &&
                    ALLOWED_SERVICES.includes(c.service)
                  );

                  // Déduplique : lavage_simple + traitement → une seule entrée "Traitement"
                  const canonicalMap = new Map();
                  // Priorité : lavage_simple > traitement
                  rawItems
                    .filter(item => item.service === 'repassage')
                    .forEach(item => canonicalMap.set('repassage', { ...item }));
                  rawItems
                    .filter(item => item.service === 'traitement')
                    .forEach(item => { if (!canonicalMap.has('lavage_simple')) canonicalMap.set('lavage_simple', { ...item, service: 'lavage_simple' }); });
                  rawItems
                    .filter(item => item.service === 'lavage_simple')
                    .forEach(item => canonicalMap.set('lavage_simple', { ...item, service: 'lavage_simple' }));

                  // Ordre d'affichage : Traitement en premier, puis Repassage
                  const serviceOrder = ['lavage_simple', 'repassage'];
                  const items = serviceOrder
                    .filter(k => canonicalMap.has(k))
                    .map(k => canonicalMap.get(k));
                  const isExpanded = isArticleExpanded(articleName, items);

                  const getQtyInCart = (itemId) => {
                    const cartItem = selectedArticles.find(a => a.id === itemId);
                    return cartItem ? cartItem.quantity : 0;
                  };

                  return (
                    <div key={articleName} style={{
                      backgroundColor: 'var(--bg-card)',
                      borderRadius: '16px',
                      padding: '12px',
                      border: '1px solid var(--border-color)',
                      display: 'flex',
                      flexDirection: 'column'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {articleName}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleExpandArticle(articleName)}
                          style={{
                            backgroundColor: isExpanded ? 'var(--bg-app)' : 'var(--primary-light)',
                            padding: '6px 14px',
                            borderRadius: '10px',
                            border: '1px solid var(--border-color)',
                            color: isExpanded ? 'var(--text-secondary)' : 'var(--primary)',
                            fontSize: '11px',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          {isExpanded ? 'Masquer' : 'Ajouter'}
                        </button>
                      </div>

                      {isExpanded && (
                        <div style={{
                          marginTop: '10px',
                          borderTop: '1px solid #f1f5f9',
                          paddingTop: '8px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px'
                        }}>
                          {items.map(item => {
                            const serviceLabel =
                              (item.service === 'lavage_simple' || item.service === 'traitement') ? 'Traitement' :
                                item.service === 'repassage' ? 'Repassage' :
                                  item.service === 'nettoyage_a_sec' ? 'Nettoyage à sec' :
                                    item.service ? item.service.replace(/_/g, ' ') : 'Service';

                            const qty = getQtyInCart(item.id);

                            return (
                              <div key={item.id || `${articleName}_${item.service}`} style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '8px 12px',
                                backgroundColor: qty > 0 ? 'var(--primary-light)' : 'var(--bg-app)',
                                borderRadius: '12px',
                                border: qty > 0 ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                                boxSizing: 'border-box'
                              }}>
                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>
                                    {serviceLabel}
                                  </div>
                                  <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)', marginTop: '1px' }}>
                                    {formatPrice(item.prix)}
                                  </div>
                                </div>

                                {qty === 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => addArticleToOrder(item)}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      backgroundColor: '#ffffff',
                                      border: '1.5px solid #002cf7',
                                      padding: '5px 12px',
                                      borderRadius: '10px',
                                      color: '#002cf7',
                                      fontSize: '11px',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                      flexShrink: 0
                                    }}
                                  >
                                    <Plus size={12} color="#002cf7" />
                                    <span>Ajouter</span>
                                  </button>
                                ) : (
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                    <input
                                      type="number"
                                      min="0"
                                      value={editQtys[item.id] !== undefined ? editQtys[item.id] : qty}
                                      onChange={(e) => setEditQtys({ ...editQtys, [item.id]: e.target.value })}
                                      style={{
                                        width: '46px',
                                        height: '30px',
                                        borderRadius: '6px',
                                        border: '1px solid #d4d4d8',
                                        textAlign: 'center',
                                        fontSize: '14px',
                                        fontWeight: 600,
                                        backgroundColor: '#ffffff'
                                      }}
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const val = editQtys[item.id] !== undefined ? editQtys[item.id] : qty;
                                        setArticleQuantity(item, val);
                                        const newEdits = { ...editQtys };
                                        delete newEdits[item.id];
                                        setEditQtys(newEdits);
                                      }}
                                      style={{
                                        width: '30px',
                                        height: '30px',
                                        borderRadius: '6px',
                                        backgroundColor: '#10b981',
                                        color: '#ffffff',
                                        border: 'none',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer'
                                      }}
                                    >
                                      <Check size={16} />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>

            {/* Niveau d'urgence matching urgencyRow */}
            <label style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', marginTop: '6px', marginBottom: '6px', display: 'block' }}>
              Urgence
            </label>
            <div style={{ display: 'flex', gap: '12px', marginBottom: '14px', opacity: isSubscriptionMode ? 0.7 : 1 }}>
              {['Normal', 'Express'].map((level) => {
                const isActive = (isSubscriptionMode ? 'Normal' : orderUrgency) === level;
                const isDisabled = isSubscriptionMode;
                return (
                  <button
                    key={level}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => !isDisabled && setOrderUrgency(level)}
                    style={{
                      flex: 1,
                      height: '42px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: '12px',
                      backgroundColor: isActive ? 'var(--primary)' : 'var(--bg-app)',
                      border: isActive ? '1px solid var(--primary)' : '1px solid var(--border-color)',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: isActive ? '#ffffff' : 'var(--text-secondary)',
                      cursor: isDisabled ? 'default' : 'pointer'
                    }}
                  >
                    {level === 'Express' ? 'Express (24h)' : 'Normal (48h)'}
                  </button>
                );
              })}
            </div>

            {/* Option Livraison */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px 14px', borderRadius: '14px', border: `1px solid ${withDelivery ? '#3b82f6' : 'var(--border-color)'}`, backgroundColor: withDelivery ? 'rgba(59, 130, 246, 0.07)' : 'var(--bg-app)', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: withDelivery ? '#3b82f6' : 'var(--text-primary)' }}>
                    Livraison à domicile
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                    {withDelivery
                      ? (deliveryType === 'free'
                        ? 'Livraison gratuite sélectionnée (0 FCFA)'
                        : (activeCustomer?.coordonnees_livraison ? 'Frais calculés selon la zone GPS du client' : 'Livraison payante (GPS client requis pour calcul auto)'))
                      : 'Le client récupère sa commande en boutique'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !withDelivery;
                    setWithDelivery(next);
                    if (!next) setDeliveryType('paid');
                  }}
                  style={{ padding: '8px 16px', borderRadius: '10px', border: 'none', backgroundColor: withDelivery ? '#3b82f6' : 'var(--border-color)', color: withDelivery ? '#ffffff' : 'var(--text-secondary)', fontWeight: 700, fontSize: '13px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  {withDelivery ? <><Check size={13} strokeWidth={2.5} /> Oui</> : 'Non'}
                </button>
              </div>

              {withDelivery && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', paddingTop: '6px', borderTop: '1px dashed var(--border-color)' }}>
                  <button
                    type="button"
                    onClick={() => setDeliveryType('paid')}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '10px',
                      border: `1.5px solid ${deliveryType === 'paid' ? '#3b82f6' : 'var(--border-color)'}`,
                      backgroundColor: deliveryType === 'paid' ? 'rgba(59, 130, 246, 0.14)' : 'var(--bg-card)',
                      color: deliveryType === 'paid' ? '#3b82f6' : 'var(--text-secondary)',
                      fontWeight: 700,
                      fontSize: '12px',
                      cursor: 'pointer'
                    }}
                  >
                    Livraison Payante
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliveryType('free')}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '10px',
                      border: `1.5px solid ${deliveryType === 'free' ? '#10b981' : 'var(--border-color)'}`,
                      backgroundColor: deliveryType === 'free' ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-card)',
                      color: deliveryType === 'free' ? '#10b981' : 'var(--text-secondary)',
                      fontWeight: 700,
                      fontSize: '12px',
                      cursor: 'pointer'
                    }}
                  >
                    Livraison Gratuite (0 F)
                  </button>
                </div>
              )}
            </div>

            {/* Option Récupération */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderRadius: '14px', border: `1px solid ${withPickup ? '#8b5cf6' : 'var(--border-color)'}`, backgroundColor: withPickup ? 'rgba(139, 92, 246, 0.07)' : 'var(--bg-app)', marginBottom: '14px' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: withPickup ? '#8b5cf6' : 'var(--text-primary)' }}>
                  Récupération à domicile
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {withPickup && activeCustomer?.coordonnees_livraison
                    ? 'Frais calculés selon la zone GPS du client'
                    : 'Le client dépose sa commande en boutique'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWithPickup(!withPickup)}
                style={{ padding: '8px 16px', borderRadius: '10px', border: 'none', backgroundColor: withPickup ? '#8b5cf6' : 'var(--border-color)', color: withPickup ? '#ffffff' : 'var(--text-secondary)', fontWeight: 700, fontSize: '13px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
              >
                {withPickup ? <><Check size={13} strokeWidth={2.5} /> Oui</> : 'Non'}
              </button>
            </div>

            {/* Avance, Mode de règlement & Réduction en grille alignée */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', marginBottom: '14px' }}>
              {(() => {
                const subRem = Number(activeCustomer?.active_subscription?.remaining_clothes || 0);
                const hasCashExcess = isSubscriptionMode && !subscribePlanId && activeCustomer?.active_subscription && subRem > 0 && getTotalClothesCount() > subRem && excessMode === 'cash';
                const disableAvance = isSubscriptionMode && !hasCashExcess;
                return (
              <div>
                <label style={{ fontSize: '11px', fontWeight: 600, color: hasCashExcess ? '#2563eb' : 'var(--text-primary)', marginBottom: '4px', display: 'block' }}>
                  {hasCashExcess ? 'Avance (FCFA) * (Excès requis)' : 'Avance (FCFA)'}
                </label>
                <input
                  type="number"
                  value={disableAvance ? '0' : orderAvance}
                  onChange={(e) => setOrderAvance(e.target.value)}
                  disabled={disableAvance}
                  style={{
                    width: '100%',
                    height: '42px',
                    backgroundColor: 'var(--bg-app)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '12px',
                    padding: '0 12px',
                    fontSize: '13px',
                    color: disableAvance ? 'var(--text-muted)' : 'var(--text-primary)',
                    fontWeight: 500,
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>
                );
              })()}

              <div>
                <label style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px', display: 'block' }}>
                  Mode Règlement
                </label>
                <select
                  style={{
                    width: '100%',
                    height: '42px',
                    backgroundColor: 'var(--bg-app)',
                    border: '1px solid var(--border-color)',
                    borderRadius: '12px',
                    padding: '0 10px',
                    fontSize: '13px',
                    color: 'var(--text-primary)',
                    fontWeight: 500,
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                  value={isSubscriptionMode ? 'abonnement' : orderPaymentMethod}
                  onChange={(e) => {
                    const val = e.target.value;
                    setOrderPaymentMethod(val);
                    if (val === 'abonnement') {
                      setPayWithSubscription(true);
                      setOrderAvance('0');
                      setOrderDiscount('0');
                      setOrderUrgency('Normal');
                    } else {
                      setPayWithSubscription(false);
                      setSubscribePlanId('');
                    }
                  }}
                >
                  <option value="Espèce">Espèce</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="abonnement">Abonnement</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px', display: 'block' }}>
                  Réduction (Montant)
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type="number"
                    min="0"
                    max="1000000"
                    value={isSubscriptionMode ? '0' : orderDiscount}
                    onChange={(e) => {
                      const val = e.target.value;
                      const num = parseInt(val, 10);
                      if (val === '') setOrderDiscount('0');
                      else if (!isNaN(num) && num >= 0) setOrderDiscount(num.toString());
                    }}
                    disabled={isSubscriptionMode}
                    placeholder="0"
                    style={{
                      width: '100%',
                      height: '42px',
                      backgroundColor: 'var(--bg-app)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '12px',
                      paddingLeft: '12px',
                      paddingRight: '45px',
                      fontSize: '13px',
                      color: isSubscriptionMode ? 'var(--text-muted)' : 'var(--text-primary)',
                      fontWeight: 500,
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                  <span style={{
                    position: 'absolute',
                    right: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    fontSize: '11px',
                    fontWeight: 700,
                    color: isSubscriptionMode ? 'var(--text-muted)' : 'var(--text-secondary)',
                    pointerEvents: 'none'
                  }}>FCFA</span>
                </div>
              </div>
            </div>

            {/* Section Dédiée Mobile Money Pleine Largeur */}
            {orderPaymentMethod === 'Mobile Money' && (
              <div style={{
                width: '100%',
                padding: '14px 16px',
                borderRadius: '16px',
                backgroundColor: 'var(--bg-app)',
                border: '1px solid var(--primary)',
                marginBottom: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                boxSizing: 'border-box'
              }}>
                <div>
                  <label style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Smartphone size={16} /> Opérateur Réseau <span style={{ color: 'var(--danger)' }}>*</span>
                  </label>
                  <MomoOperatorSelector value={momoOperator} onChange={setMomoOperator} />
                </div>

                <div>
                  <label style={{ fontSize: '11px', fontWeight: 600, color: 'var(--primary)', marginBottom: '6px', display: 'block' }}>
                    N° Référence Transaction Mobile Money <span style={{ color: 'var(--danger)' }}>*</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: 12345678 (8 à 15 chiffres)"
                    value={momoRefNumber}
                    maxLength={15}
                    inputMode="numeric"
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 15);
                      setMomoRefNumber(val);
                      if (momoRefError) setMomoRefError('');
                    }}
                    style={{
                      width: '100%',
                      height: '44px',
                      backgroundColor: 'var(--bg-card)',
                      border: momoRefError ? '1px solid var(--danger)' : '1px solid var(--border-color)',
                      borderRadius: '12px',
                      padding: '0 14px',
                      fontSize: '13px',
                      color: 'var(--text-primary)',
                      fontWeight: 500,
                      outline: 'none',
                      boxSizing: 'border-box'
                    }}
                  />
                  {momoRefError && (
                    <div style={{ fontSize: '11px', color: 'var(--danger)', marginTop: '4px', fontWeight: 600 }}>
                      {momoRefError}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Live Receipt Card matching receiptPreviewCard */}
            {(() => {
              const isSubscriptionActive = (!!payWithSubscription || !!subscribePlanId) && activeCustomer && (!!activeCustomer.active_subscription || !!subscribePlanId);

              let currentTotal = 0;
              let isImmediateSub = false;
              let subPlan = null;

              if (subscribePlanId) {
                subPlan = catalog.find(c => c.id === subscribePlanId && c.categorie === 'abonnement');
                currentTotal = subPlan ? subPlan.prix : 0;
                isImmediateSub = true;
              } else if (isSubscriptionActive) {
                const subRemPreview = Number(activeCustomer?.active_subscription?.remaining_clothes || 0);
                const reqClothesPreview = getTotalClothesCount();
                if (reqClothesPreview > subRemPreview && excessMode === 'cash') {
                  let toSkip = subRemPreview;
                  let excAmt = 0;
                  for (const item of selectedArticles) {
                    const qty = Number(item.quantity || 0);
                    const unitPrice = Number(item.price || 0);
                    if (qty <= 0) continue;
                    if (toSkip >= qty) { toSkip -= qty; }
                    else { excAmt += (qty - toSkip) * unitPrice; toSkip = 0; }
                  }
                  currentTotal = excAmt;
                } else {
                  currentTotal = 0;
                }
              } else {
                currentTotal = selectedArticles.reduce((sum, item) => sum + (item.price * item.quantity), 0);
              }

              const hasCashExcessPreview = isSubscriptionActive && !isImmediateSub && activeCustomer?.active_subscription && getTotalClothesCount() > Number(activeCustomer.active_subscription.remaining_clothes || 0) && excessMode === 'cash';

              if ((!isSubscriptionActive || hasCashExcessPreview) && orderUrgency === 'Express') {
                const expressMarkupItem = catalog.find(c => c.id === 'setting_express_markup');
                const expressMarkup = expressMarkupItem ? Number(expressMarkupItem.prix) : 50;
                currentTotal = Math.round(currentTotal * (1 + expressMarkup / 100));
              }

              const selectedImmediatePlanPreview = isImmediateSub ? catalog.find(c => c.id === subscribePlanId) : null;
              const hasFreeDeliverySubPreview = isSubscriptionActive && (isImmediateSub ? !!selectedImmediatePlanPreview?.livraison_gratuite : db.isCustomerFreeDeliverySubscription(activeCustomer));
              const isFreeDeliveryPreview = withDelivery && (hasFreeDeliverySubPreview || deliveryType === 'free');
              const discountAmount = Math.min(Number(orderDiscount) || 0, currentTotal);
              const deliveryCalcPreview = (withDelivery && !isFreeDeliveryPreview)
                ? db.calculateDeliveryFee(selectedOrderStoreId || 'store_central', activeCustomer?.coordonnees_livraison, activeCustomer?.latitude, activeCustomer?.longitude)
                : { fee: 0, distanceKm: 0 };
              const deliveryFeePreview = (withDelivery && !isFreeDeliveryPreview) ? (deliveryCalcPreview.fee || 0) : 0;

              const pickupCalcPreview = withPickup
                ? db.calculatePickupFee(selectedOrderStoreId || 'store_central', activeCustomer?.coordonnees_livraison, activeCustomer?.latitude, activeCustomer?.longitude)
                : { fee: 0, distanceKm: 0 };
              const pickupFeePreview = withPickup ? (pickupCalcPreview.fee || 0) : 0;

              const netTotal = currentTotal - discountAmount + deliveryFeePreview + pickupFeePreview;

              const currentAvance = (isSubscriptionActive && !isImmediateSub && !hasCashExcessPreview) ? 0 : (parseFloat(orderAvance) || 0);
              const currentReste = netTotal - currentAvance;

              const expressHours = catalog.find(c => c.id === 'setting_express_hours')?.prix || 24;
              const normalHours = catalog.find(c => c.id === 'setting_normal_hours')?.prix || 48;
              const delay = orderUrgency === 'Express' ? `${expressHours}h (Express)` : `${normalHours}h (Normal)`;

              return (
                <div style={{
                  backgroundColor: 'var(--bg-app)',
                  border: '1px solid var(--border-color)',
                  borderRadius: '16px',
                  padding: '16px',
                  margin: '14px 0',
                  display: 'flex',
                  flexDirection: 'column'
                }}>
                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.6px', marginBottom: '10px' }}>
                    Facturation
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Total Brut</span>
                    <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: 600 }}>
                      {isSubscriptionActive && !isImmediateSub ? 'Débit forfait abonnement' : formatPrice(currentTotal)}
                    </span>
                  </div>

                  {discountAmount > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Réduction (Montant)</span>
                      <span style={{ fontSize: '12px', color: 'var(--danger)', fontWeight: 700 }}>-{formatPrice(discountAmount)}</span>
                    </div>
                  )}

                  {isFreeDeliveryPreview && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#10b981', fontWeight: 700 }}>Livraison à domicile</span>
                      <span style={{ fontSize: '12px', color: '#10b981', fontWeight: 700 }}>Gratuite (0 FCFA)</span>
                    </div>
                  )}
                  {!isFreeDeliveryPreview && withDelivery && deliveryFeePreview > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#3b82f6', fontWeight: 700 }}>Frais de Livraison ({deliveryCalcPreview.distanceKm} km)</span>
                      <span style={{ fontSize: '12px', color: '#3b82f6', fontWeight: 700 }}>+{formatPrice(deliveryFeePreview)}</span>
                    </div>
                  )}
                  {!isFreeDeliveryPreview && withDelivery && deliveryFeePreview === 0 && activeCustomer && !activeCustomer.coordonnees_livraison && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#f59e0b', fontWeight: 600 }}>Livraison</span>
                      <span style={{ fontSize: '11px', color: '#f59e0b' }}>GPS client non renseigné</span>
                    </div>
                  )}

                  {withPickup && pickupFeePreview > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#10b981', fontWeight: 700 }}>Frais de Récupération ({pickupCalcPreview.distanceKm} km)</span>
                      <span style={{ fontSize: '12px', color: '#10b981', fontWeight: 700 }}>+{formatPrice(pickupFeePreview)}</span>
                    </div>
                  )}
                  {withPickup && pickupFeePreview === 0 && activeCustomer && !activeCustomer.coordonnees_livraison && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#f59e0b', fontWeight: 600 }}>Récupération</span>
                      <span style={{ fontSize: '11px', color: '#f59e0b' }}>GPS client non renseigné</span>
                    </div>
                  )}

                  {isImmediateSub && subPlan ? (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Abonnement Choisi</span>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)' }}>
                          {subPlan.article} ({subPlan.nombre_vetements || 0} vêt.)
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Prix Souscription</span>
                        <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: 600 }}>{formatPrice(subPlan.prix)}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Vêtements Commande En Cours</span>
                        <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: 600 }}>
                          {getTotalClothesCount()} vêt. (Valeur {formatPrice(selectedArticles.reduce((sum, item) => sum + (item.price * item.quantity), 0))})
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Prise en Charge par l'Abonnement</span>
                        <span style={{ fontSize: '12px', color: 'var(--success)', fontWeight: 700 }}>
                          -{getTotalClothesCount()} vêt. (0 FCFA)
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 600 }}>Solde Restant (Nouvel Abonnement)</span>
                        <span style={{ fontSize: '13px', color: 'var(--success)', fontWeight: 700 }}>
                          {Math.max(0, (subPlan.nombre_vetements || 0) - getTotalClothesCount())} vêt.
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 600 }}>Net à Payer (Abonnement)</span>
                        <span style={{ fontSize: '13px', color: 'var(--primary)', fontWeight: 700 }}>{formatPrice(netTotal)}</span>
                      </div>
                    </>
                  ) : isSubscriptionActive && !isImmediateSub && activeCustomer && activeCustomer.active_subscription ? (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Formule Active</span>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)' }}>
                          {activeCustomer.active_subscription.name}
                        </span>
                      </div>
                      {settledPrevSub && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                          <span style={{ fontSize: '12px', color: '#ef4444', fontWeight: 600 }}>
                            Ancien forfait ({settledPrevSub.name})
                          </span>
                          <span style={{ fontSize: '12px', color: '#ef4444', fontWeight: 700 }}>
                            -{settledPrevSub.covered_clothes} vêt. (Épuisé & retiré)
                          </span>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Solde Actuel</span>
                        <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: 600 }}>
                          {activeCustomer.active_subscription.remaining_clothes} vêt.
                        </span>
                      </div>
                      {(() => {
                        const neededFromActive = settledPrevSub
                          ? Math.max(0, getTotalClothesCount() - Number(settledPrevSub.covered_clothes || 0))
                          : getTotalClothesCount();
                        const deductedFromActive = Math.min(neededFromActive, Number(activeCustomer.active_subscription.remaining_clothes || 0));
                        const remainingAfter = Math.max(0, Number(activeCustomer.active_subscription.remaining_clothes || 0) - neededFromActive);
                        return (
                          <>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>
                                {settledPrevSub ? 'Excédent Déduit (Nouvel Abo)' : 'Vêtements Déduits'}
                              </span>
                              <span style={{ fontSize: '12px', color: 'var(--danger)', fontWeight: 700 }}>
                                -{deductedFromActive} vêt.
                              </span>
                            </div>
                            {hasCashExcessPreview && (
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <span style={{ fontSize: '12px', color: '#2563eb', fontWeight: 700 }}>
                                  Excédent Facturé (+{neededFromActive - Number(activeCustomer.active_subscription.remaining_clothes || 0)} vêt.)
                                </span>
                                <span style={{ fontSize: '12px', color: '#2563eb', fontWeight: 700 }}>
                                  {formatPrice(currentTotal)}
                                </span>
                              </div>
                            )}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 600 }}>Solde Restant (Abonnement)</span>
                              <span style={{ fontSize: '13px', color: 'var(--success)', fontWeight: 700 }}>
                                {remainingAfter} vêt.
                              </span>
                            </div>
                          </>
                        );
                      })()}
                    </>
                  ) : (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 600 }}>Net à Payer</span>
                      <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 700 }}>{formatPrice(netTotal)}</span>
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Acompte (Avance)</span>
                    <span style={{ fontSize: '12px', color: 'var(--text-primary)', fontWeight: 600 }}>{formatPrice(currentAvance)}</span>
                  </div>

                  <div style={{ height: '1px', backgroundColor: 'var(--border-color)', margin: '8px 0' }} />

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 700 }}>Solde Restant</span>
                    <span style={{ fontSize: '14px', fontWeight: 800, color: currentReste > 0 ? 'var(--danger)' : 'var(--success)' }}>
                      {formatPrice(currentReste)}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 500 }}>Mode règlement :</span>
                    <span style={{ fontSize: '11px', color: 'var(--text-primary)', fontWeight: 600 }}>
                      {isSubscriptionActive && !isImmediateSub ? 'Abonnement' : orderPaymentMethod}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                    <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 500 }}>Disponibilité :</span>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--primary)' }}>Sous {delay}</span>
                  </div>
                </div>
              );
            })()}

            {/* Buttons row matching app */}
            <div style={{ display: 'flex', flexDirection: 'row', gap: '10px', marginTop: '16px' }}>
              <button
                type="button"
                onClick={handleCancelOrder}
                style={{
                  flex: 1,
                  height: '48px',
                  borderRadius: '16px',
                  backgroundColor: '#f1f5f9',
                  border: '1px solid #cbd5e1',
                  color: '#475569',
                  fontSize: '14px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Annuler
              </button>

              <StatefulButton
                type="button"
                variant="primary"
                onClick={handleCreateOrder}
                loadingText="Enregistrement..."
                style={{
                  flex: 2,
                  height: '48px',
                  borderRadius: '16px',
                  backgroundColor: '#2563eb',
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '14px',
                  fontWeight: 600,
                }}
              >
                Enregistrer la Commande
              </StatefulButton>
            </div>

          </div>
        </div>
      </div>

      {pendingSubPaymentPlan && activeCustomer && (
        <SubscriptionPaymentModal
          isOpen={!!pendingSubPaymentPlan}
          plan={pendingSubPaymentPlan}
          customerName={`${activeCustomer.prenom || ''} ${activeCustomer.nom || ''}`.trim() || activeCustomer.telephone}
          isSubmitting={isSubscribingInline}
          onClose={() => !isSubscribingInline && setPendingSubPaymentPlan(null)}
          onConfirm={async () => {
            if (isSubscribingInline) return;
            setIsSubscribingInline(true);
            try {
              const prevSubSnap = activeCustomer.active_subscription && Number(activeCustomer.active_subscription.remaining_clothes || 0) > 0
                ? {
                    name: activeCustomer.active_subscription.name || 'Abonnement',
                    total_clothes: Number(activeCustomer.active_subscription.total_clothes || 25),
                    covered_clothes: Number(activeCustomer.active_subscription.remaining_clothes || 0)
                  }
                : null;
              await db.subscribeCustomer(activeCustomer.id, pendingSubPaymentPlan.id, { allowWhenActive: true });
              if (prevSubSnap) {
                setSettledPrevSub(prevSubSnap);
              }
              setExcessPlanId('');
              if (refreshAdminData) refreshAdminData();
              setSubscribePlanId('');
              setPayWithSubscription(true);
              setOrderPaymentMethod('abonnement');
              setPendingSubPaymentPlan(null);
            } catch (err) {
              alert('Erreur lors de la souscription : ' + (err.message || err));
            } finally {
              setIsSubscribingInline(false);
            }
          }}
        />
      )}
    </ModalPortal>
  );
}
