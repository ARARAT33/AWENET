export type UiLang = "hy" | "en" | "ru";

export const SECURITY_STRINGS: Record<
  UiLang,
  {
    title: string;
    subtitle: string;
    securityScore: string;
    pqcTitle: string;
    runSelfTest: string;
    genesisTitle: string;
    anchorGenesis: string;
    verifyGenesis: string;
    recoveryTitle: string;
    generateCodes: string;
    sessionsTitle: string;
    revokeOthers: string;
    keysTitle: string;
    rotateKey: string;
    qrTitle: string;
    createQr: string;
    limitTitle: string;
    saveLimit: string;
  }
> = {
  hy: {
    title: "Անվտանգության Կենտրոն և PQC",
    subtitle: "Հետքվանտային կրիպտոգրաֆիա (FIPS 203/204/205), Genesis իշխանություն, վերականգնման կոդեր և QR մուտք",
    securityScore: "Անվտանգության գնահատական",
    pqcTitle: "Հետքվանտային և Հիբրիդ Կրիպտոգրաֆիա",
    runSelfTest: "Ստուգել PQC ալգորիթմները",
    genesisTitle: "Անկախ Genesis Իշխանություն",
    anchorGenesis: "Հաստատել Genesis Մանիֆեստը",
    verifyGenesis: "Ստուգել ստորագրությունը",
    recoveryTitle: "Վերականգնման Կոդեր (մեկանգամյա)",
    generateCodes: "Ստեղծել 8 նոր կոդ",
    sessionsTitle: "Ակտիվ սեսիաներ և սարքեր",
    revokeOthers: "Դուրս գալ մյուսներից",
    keysTitle: "Բանալիների ռոտացիա և չեղարկում",
    rotateKey: "Թարմացնել PQC բանալին",
    qrTitle: "QR մուտք նոր սարքով",
    createQr: "Ստեղծել QR կոդ",
    limitTitle: "Օրական ծախսի սահմանաչափ",
    saveLimit: "Պահպանել սահմանաչափը"
  },
  en: {
    title: "Security Center & PQC",
    subtitle: "NIST FIPS 203/204/205 post-quantum cryptography, independent Genesis Authority, recovery codes & QR pairing",
    securityScore: "Security Score",
    pqcTitle: "Post-Quantum & Hybrid Cryptography",
    runSelfTest: "Run PQC Self-Test",
    genesisTitle: "Independent Genesis Authority",
    anchorGenesis: "Anchor Genesis Manifest",
    verifyGenesis: "Verify Signature",
    recoveryTitle: "One-Time Recovery Codes",
    generateCodes: "Generate 8 Codes",
    sessionsTitle: "Active Sessions & Devices",
    revokeOthers: "Sign Out Others",
    keysTitle: "Key Rotation & Revocation",
    rotateKey: "Rotate PQC Key",
    qrTitle: "QR Device Pairing",
    createQr: "Create QR Challenge",
    limitTitle: "Daily Spending Limit",
    saveLimit: "Save Limit"
  },
  ru: {
    title: "Центр безопасности и PQC",
    subtitle: "Постквантовая криптография (FIPS 203/204/205), Genesis Authority, коды восстановления и вход по QR",
    securityScore: "Оценка безопасности",
    pqcTitle: "Постквантовая и гибридная криптография",
    runSelfTest: "Запустить самопроверку PQC",
    genesisTitle: "Независимый Genesis Authority",
    anchorGenesis: "Зафиксировать Genesis манифест",
    verifyGenesis: "Проверить подпись",
    recoveryTitle: "Одноразовые коды восстановления",
    generateCodes: "Создать 8 кодов",
    sessionsTitle: "Активные сессии и устройства",
    revokeOthers: "Выйти с других",
    keysTitle: "Ротация и отзыв ключей",
    rotateKey: "Обновить PQC ключ",
    qrTitle: "Вход по QR коду",
    createQr: "Создать QR код",
    limitTitle: "Дневной лимит трат",
    saveLimit: "Сохранить лимит"
  }
};

export const PAYMENT_STRINGS: Record<
  UiLang,
  {
    title: string;
    subtitle: string;
    feesTitle: string;
    merchantsTitle: string;
    createMerchant: string;
    checkoutTitle: string;
    createIntent: string;
    intentsTitle: string;
    disputesTitle: string;
    subsTitle: string;
    webhooksTitle: string;
    integrateTitle: string;
  }
> = {
  hy: {
    title: "ONECOIN Վճարային Մոդուլ",
    subtitle: "Միասնական checkout, 1–5% թափանցիկ ONEBANK միջնորդավճար, QR վճարում, վերադարձներ, վեճեր և Webhook-եր",
    feesTitle: "ONEBANK Միջնորդավճարներ (1–5%)",
    merchantsTitle: "Վաճառողի հաշիվներ (Merchant API)",
    createMerchant: "Ստեղծել Merchant հաշիվ",
    checkoutTitle: "Նոր վճարման հարցում (Checkout)",
    createIntent: "Ստեղծել վճարում",
    intentsTitle: "Վճարումների պատմություն",
    disputesTitle: "Վեճերի կարգավորում",
    subsTitle: "Բաժանորդագրություններ",
    webhooksTitle: "Ստորագրված Webhook-եր",
    integrateTitle: "Կայքի ինտեգրման օրինակ"
  },
  en: {
    title: "ONECOIN Payment Module",
    subtitle: "Reusable checkout, transparent 1–5% ONEBANK fees, QR payments, refunds, disputes & HMAC webhooks",
    feesTitle: "ONEBANK Fee Schedule (1–5%)",
    merchantsTitle: "Merchant Accounts (API)",
    createMerchant: "Create Merchant",
    checkoutTitle: "Create Payment Intent",
    createIntent: "Create Checkout",
    intentsTitle: "Payment Intents",
    disputesTitle: "Dispute Resolution",
    subsTitle: "Subscriptions",
    webhooksTitle: "Signed Webhooks",
    integrateTitle: "Website Integration Snippet"
  },
  ru: {
    title: "Платёжный модуль ONECOIN",
    subtitle: "Универсальный checkout, прозрачная комиссия ONEBANK 1–5%, QR оплата, возвраты, споры и webhook",
    feesTitle: "Комиссии ONEBANK (1–5%)",
    merchantsTitle: "Аккаунты мерчантов (API)",
    createMerchant: "Создать мерчанта",
    checkoutTitle: "Создать платёж",
    createIntent: "Создать checkout",
    intentsTitle: "История платежей",
    disputesTitle: "Разрешение споров",
    subsTitle: "Подписки",
    webhooksTitle: "Подписанные webhook",
    integrateTitle: "Пример интеграции на сайт"
  }
};
