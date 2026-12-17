import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.MONGODB_URI || process.env.MONGO_URL;

function applyCors(req, res) {
    const origin = req?.headers?.origin;
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    if (origin) {
        res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');

    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return true;
    }
    return false;
}

const REQUEST_SCOPES = {
    settlements: { collection: 'settlements', prefix: 'SET', responseKey: 'settlements' },
    'dues-requests': { collection: 'dues_requests', prefix: 'DUE', responseKey: 'duesRequests' },
    'attempt-requests': { collection: 'attempt_requests', prefix: 'ATT', responseKey: 'attemptRequests' }
};

export default async function handler(req, res) {
    if (applyCors(req, res)) return;

    if (!uri) {
        return res.status(500).json({ success: false, message: 'قاعدة البيانات غير مهيأة (MONGODB_URI مفقود)' });
    }

    const rawBody = typeof req.body === 'string'
        ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })()
        : (req.body || {});

    const scopeKey = String(req.query?.scope || rawBody?.scope || '').trim();
    const scopeCfg = REQUEST_SCOPES[scopeKey] || null;

    const allowedTypes = ['expenses', 'revenues', 'payouts', 'merchants'];
    const requestedType = req.query?.type || rawBody?.type;

    let client;
    try {
        client = new MongoClient(uri);
        await client.connect();
        const db = client.db('safira');

        // مسارات طلبات المندوب المدمجة (settlements / dues-requests / attempt-requests)
        if (scopeCfg) {
            const col = db.collection(scopeCfg.collection);

            if (req.method === 'GET') {
                const filter = {};
                if (req.query?.courierId) {
                    filter.courierId = String(req.query.courierId);
                }
                const items = await col.find(filter).sort({ createdAt: -1 }).toArray();
                return res.status(200).json({
                    success: true,
                    [scopeCfg.responseKey]: items,
                    requests: items,
                    data: items
                });
            }

            if (req.method === 'POST') {
                const doc = {
                    ...rawBody,
                    scope: scopeKey,
                    id: rawBody?.id || `${scopeCfg.prefix}-${Date.now()}`,
                    status: rawBody?.status || 'قيد المراجعة',
                    createdAt: rawBody?.createdAt || new Date().toISOString()
                };
                await col.insertOne(doc);
                return res.status(201).json({
                    success: true,
                    message: 'تم إرسال الطلب بنجاح',
                    data: doc
                });
            }

            if (req.method === 'PATCH' || req.method === 'PUT') {
                const targetId = req.query?.id || rawBody?.id;
                if (!targetId) {
                    return res.status(400).json({ success: false, message: 'معرّف الطلب (id) مطلوب' });
                }
                const idConditions = [{ id: String(targetId) }];
                if (ObjectId.isValid(String(targetId))) {
                    idConditions.push({ _id: new ObjectId(String(targetId)) });
                }
                const { _id, ...safeUpdates } = rawBody || {};
                const updated = await col.findOneAndUpdate(
                    { $or: idConditions },
                    { $set: { ...safeUpdates, updatedAt: new Date().toISOString() } },
                    { returnDocument: 'after' }
                );
                return res.status(200).json({
                    success: true,
                    data: updated?.value || updated || null
                });
            }

            return res.status(405).json({ success: false, error: 'Method not allowed' });
        }

        // مسار المالية والخزينة الأصلي
        if (req.method === 'GET') {
            if (requestedType && allowedTypes.includes(requestedType)) {
                const items = await db.collection(requestedType).find({}).sort({ createdAt: -1 }).toArray();
                return res.status(200).json(items);
            }

            const [revenues, expenses] = await Promise.all([
                db.collection('revenues').find({}).sort({ createdAt: -1 }).toArray(),
                db.collection('expenses').find({}).sort({ createdAt: -1 }).toArray()
            ]);

            return res.status(200).json({
                success: true,
                incomes: revenues,
                revenues,
                expenses
            });
        }

        if (req.method === 'POST') {
            const type = allowedTypes.includes(requestedType) ? requestedType : 'expenses';
            const collection = db.collection(type);

            let prefix = 'FIN';
            if (type === 'payouts') prefix = 'PAY';
            else if (type === 'revenues') prefix = 'REV';
            else if (type === 'expenses') prefix = 'EXP';
            else if (type === 'merchants') prefix = 'MER';

            const newItem = {
                ...rawBody,
                type,
                id: rawBody?.id || `${prefix}-${Date.now()}`,
                createdAt: new Date()
            };

            await collection.insertOne(newItem);
            return res.status(201).json({
                success: true,
                message: 'تم الحفظ بنجاح سحابياً',
                data: newItem
            });
        }

        if (req.method === 'DELETE') {
            const targetId = req.query?.id || rawBody?.id;
            if (!targetId) {
                return res.status(400).json({ success: false, message: 'معرّف العنصر (id) مطلوب للحذف النهائي' });
            }

            const collectionsToCheck = (requestedType && allowedTypes.includes(requestedType))
                ? [requestedType]
                : ['revenues', 'expenses'];

            const idConditions = [{ id: String(targetId) }];
            if (ObjectId.isValid(String(targetId))) {
                idConditions.push({ _id: new ObjectId(String(targetId)) });
            }

            let deletedCount = 0;
            for (const colName of collectionsToCheck) {
                const result = await db.collection(colName).deleteOne({ $or: idConditions });
                deletedCount += result.deletedCount || 0;
                if (deletedCount > 0) break;
            }

            return res.status(200).json({
                success: true,
                deletedCount,
                message: deletedCount > 0
                    ? 'تم الحذف النهائي من قاعدة البيانات بنجاح'
                    : 'السجل غير موجود في قاعدة البيانات'
            });
        }

        return res.status(405).json({ success: false, error: 'Method not allowed' });

    } catch (error) {
        console.error("Finance API Error:", error);
        return res.status(500).json({ success: false, message: 'خطأ في الخادم', error: error.message });
    } finally {
        if (client) await client.close();
    }
}
