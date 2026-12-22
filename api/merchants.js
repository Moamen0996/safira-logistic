import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.MONGODB_URI || process.env.MONGO_URL;

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    let client;
    try {
        client = new MongoClient(uri);
        await client.connect();
        const db = client.db('safira');
        const collection = db.collection('merchants');
        const shipmentsCollection = db.collection('shipments');

        if (req.method === 'GET') {
            const merchants = await collection.find({}).toArray();
            return res.status(200).json(merchants);
        }

        if (req.method === 'POST') {
            const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            const externalName = String(body.externalMerchantName || '').trim();

            const docToInsert = {
                name: String(body.name || '').trim(),
                phone: String(body.phone || '').trim(),
                username: String(body.username || body.name || '').trim(),
                shippingType: body.shippingType || 'inclusive',
                status: body.status || 'active',
                ...(body.pass ? { pass: body.pass } : {}),
                createdAt: new Date()
            };

            const result = await collection.insertOne(docToInsert);
            const insertedId = result.insertedId;
            const merchantDoc = { ...docToInsert, _id: insertedId, id: insertedId.toString() };

            // ربط شحنات التاجر الخارجي القديمة بالتاجر الجديد في قاعدة البيانات
            if (externalName) {
                await shipmentsCollection.updateMany(
                    {
                        isDeleted: { $ne: true },
                        $or: [
                            { customMerchant: externalName },
                            { merchant: externalName },
                            { merchantName: externalName }
                        ]
                    },
                    {
                        $set: {
                            merchantId: insertedId.toString(),
                            merchant: merchantDoc.name || externalName
                        },
                        $unset: { customMerchant: '' }
                    }
                );
            }

            return res.status(201).json({
                success: true,
                id: insertedId,
                merchant: merchantDoc
            });
        }

        if (req.method === 'PUT') {
            const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            const id = body.id || req.query?.id;
            if (!id || !ObjectId.isValid(id)) {
                return res.status(400).json({ success: false, message: 'معرف التاجر غير صالح' });
            }

            const { _id, id: _ignoredId, ...updateFields } = body;
            const result = await collection.updateOne(
                { _id: new ObjectId(id) },
                { $set: { ...updateFields, updatedAt: new Date() } }
            );

            if (result.matchedCount === 0) {
                return res.status(404).json({ success: false, message: 'التاجر غير موجود' });
            }

            return res.status(200).json({ success: true, message: 'تم التحديث بنجاح' });
        }

        if (req.method === 'DELETE') {
            const { id } = req.query;

            if (!id || !ObjectId.isValid(id)) {
                return res.status(400).json({ success: false, message: 'معرف التاجر غير صالح' });
            }

            const result = await collection.deleteOne({ _id: new ObjectId(id) });

            if (result.deletedCount === 0) {
                return res.status(404).json({ success: false, message: 'التاجر غير موجود' });
            }

            return res.status(200).json({ success: true, message: 'تم الحذف بنجاح' });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (error) {
        console.error("API Error:", error);
        return res.status(500).json({ success: false, message: 'خطأ في الاتصال بقاعدة البيانات' });
    } finally {
        if (client) await client.close();
    }
}
