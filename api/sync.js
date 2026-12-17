import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI || process.env.MONGO_URL;

export default async function handler(req, res) {
    const origin = req?.headers?.origin;
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    if (origin) {
        res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');

    if (req.method === 'OPTIONS') return res.status(204).end();

    if (!uri) {
        return res.status(500).json({ success: false, message: 'MONGODB_URI غير مضبوط في متغيرات البيئة' });
    }

    let client;
    try {
        client = new MongoClient(uri);
        await client.connect();
        const db = client.db('safira');
        const syncCollection = db.collection('main_sync');
        const ratesCollection = db.collection('rates');

        if (req.method === 'GET') {
            const doc = await syncCollection.findOne({ singletonKey: 'main_db' });
            const data = doc && doc.data && typeof doc.data === 'object' ? { ...doc.data } : {};

            if (!Array.isArray(data.statusRules) || data.statusRules.length === 0) {
                const ratesDoc = await ratesCollection.findOne({ type: 'shipping_rates_config' });
                if (Array.isArray(ratesDoc?.statusRules) && ratesDoc.statusRules.length > 0) {
                    data.statusRules = ratesDoc.statusRules;
                } else if (!Array.isArray(data.statusRules)) {
                    data.statusRules = [];
                }
            }

            return res.status(200).json(data);
        }

        if (req.method === 'POST') {
            let body = req.body;
            if (typeof body === 'string') {
                try { body = JSON.parse(body); } catch (e) { body = {}; }
            }
            body = body && typeof body === 'object' ? body : {};

            const existingDoc = await syncCollection.findOne({ singletonKey: 'main_db' });
            const existingData = existingDoc && existingDoc.data && typeof existingDoc.data === 'object'
                ? existingDoc.data
                : {};

            const mergedData = { ...existingData, ...body };
            const explicitRulesUpdate =
                body.allowEmptyStatusRules === true || body.clearStatusRules === true;

            if (Array.isArray(body.statusRules)) {
                if (body.statusRules.length > 0 || explicitRulesUpdate) {
                    mergedData.statusRules = body.statusRules;
                } else if (Array.isArray(existingData.statusRules)) {
                    mergedData.statusRules = existingData.statusRules;
                } else {
                    mergedData.statusRules = [];
                }
            } else if (Array.isArray(existingData.statusRules)) {
                mergedData.statusRules = existingData.statusRules;
            }

            delete mergedData.allowEmptyStatusRules;
            delete mergedData.clearStatusRules;

            await syncCollection.updateOne(
                { singletonKey: 'main_db' },
                { $set: { data: mergedData, updatedAt: new Date() } },
                { upsert: true }
            );

            if (Array.isArray(body.statusRules) && (body.statusRules.length > 0 || explicitRulesUpdate)) {
                await ratesCollection.updateOne(
                    { type: 'shipping_rates_config' },
                    { $set: { statusRules: mergedData.statusRules, updatedAt: new Date() } },
                    { upsert: true }
                );
            }

            return res.status(200).json({ success: true, message: 'تمت المزامنة بنجاح' });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (error) {
        console.error("Sync Error:", error);
        return res.status(500).json({ success: false, message: 'خطأ في الخادم' });
    } finally {
        if (client) await client.close();
    }
}
