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
        const collection = db.collection('merchant_requests');

        if (req.method === 'GET') {
            const requests = await collection.find({}).toArray();
            return res.status(200).json(requests);
        }

        if (req.method === 'POST') {
            const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            const newRequest = {
                ...body,
                createdAt: new Date(),
                status: body.status || 'قيد المراجعة'
            };
            const result = await collection.insertOne(newRequest);
            return res.status(201).json({
                success: true,
                id: result.insertedId,
                request: { ...newRequest, _id: result.insertedId }
            });
        }

        if (req.method === 'DELETE') {
            const { id } = req.query;
            if (!id || !ObjectId.isValid(id)) {
                return res.status(400).json({ success: false, message: 'معرف الطلب غير صالح' });
            }
            const result = await collection.deleteOne({ _id: new ObjectId(id) });
            if (result.deletedCount === 0) {
                return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
            }
            return res.status(200).json({ success: true, message: 'تم الحذف بنجاح' });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (error) {
        console.error("Merchant Requests Error:", error);
        return res.status(500).json({ success: false, message: 'خطأ في الاتصال بقاعدة البيانات' });
    } finally {
        if (client) await client.close();
    }
}
