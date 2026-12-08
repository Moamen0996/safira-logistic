import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI || process.env.MONGO_URL;

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (!uri) {
        return res.status(500).json({ success: false, message: 'MONGODB_URI غير مضبوط في متغيرات البيئة' });
    }

    let client;
    try {
        client = new MongoClient(uri);
        await client.connect();
        const db = client.db('safira');
        const collection = db.collection('rates');
        const syncCollection = db.collection('main_sync');

        if (req.method === 'GET') {
            const data = await collection.findOne({ type: 'shipping_rates_config' });
            let statusRules = Array.isArray(data?.statusRules) ? data.statusRules : [];

            if (statusRules.length === 0) {
                const syncDoc = await syncCollection.findOne({ singletonKey: 'main_db' });
                if (Array.isArray(syncDoc?.data?.statusRules) && syncDoc.data.statusRules.length > 0) {
                    statusRules = syncDoc.data.statusRules;
                }
            }

            return res.status(200).json({
                rates: Array.isArray(data?.rates) ? data.rates : [],
                courierRates: Array.isArray(data?.courierRates) ? data.courierRates : [],
                statusRules,
                updatedAt: data?.updatedAt || null
            });
        }

        if (req.method === 'POST') {
            let body = req.body;
            if (typeof body === 'string') {
                try { body = JSON.parse(body); } catch (e) { body = {}; }
            }
            body = body || {};

            const currentConfig = await collection.findOne({ type: 'shipping_rates_config' });

            const explicitRulesUpdate =
                body.allowEmptyStatusRules === true || body.clearStatusRules === true;

            if (currentConfig && currentConfig.updatedAt && !explicitRulesUpdate && !(Array.isArray(body.statusRules) && body.statusRules.length > 0)) {
                const timeDiff = Date.now() - new Date(currentConfig.updatedAt).getTime();
                if (timeDiff < 250) {
                    return res.status(200).json({ success: true, message: "تم تجاهل الطلب المكرر اللحظي" });
                }
            }

            const existingRates = Array.isArray(currentConfig?.rates) ? currentConfig.rates : [];
            const existingCourierRates = Array.isArray(currentConfig?.courierRates) ? currentConfig.courierRates : [];
            const existingStatusRules = Array.isArray(currentConfig?.statusRules) ? currentConfig.statusRules : [];

            const nextRates = (Array.isArray(body.rates) && (body.rates.length > 0 || body.allowEmptyRates === true))
                ? body.rates
                : existingRates;

            const nextCourierRates = (Array.isArray(body.courierRates) && (body.courierRates.length > 0 || body.allowEmptyCourierRates === true))
                ? body.courierRates
                : existingCourierRates;

            const nextStatusRules = (Array.isArray(body.statusRules) && (body.statusRules.length > 0 || explicitRulesUpdate))
                ? body.statusRules
                : existingStatusRules;

            await collection.updateOne(
                { type: 'shipping_rates_config' },
                {
                    $set: {
                        rates: nextRates,
                        courierRates: nextCourierRates,
                        statusRules: nextStatusRules,
                        updatedAt: new Date()
                    }
                },
                { upsert: true }
            );

            if (Array.isArray(body.statusRules) && (body.statusRules.length > 0 || explicitRulesUpdate)) {
                await syncCollection.updateOne(
                    { singletonKey: 'main_db' },
                    { $set: { 'data.statusRules': nextStatusRules, updatedAt: new Date() } },
                    { upsert: true }
                );
            }

            return res.status(200).json({
                success: true,
                message: "تم الحفظ سحابياً بنجاح",
                ratesCount: nextRates.length,
                courierRatesCount: nextCourierRates.length,
                statusRulesCount: nextStatusRules.length
            });
        }

        return res.status(405).json({ success: false, message: 'Method not allowed' });
    } catch (error) {
        console.error("Rates API Error:", error);
        return res.status(500).json({ success: false, message: 'خطأ في الاتصال بقاعدة البيانات', error: error.message });
    } finally {
        if (client) {
            await client.close();
        }
    }
}
