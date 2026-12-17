import { MongoClient } from 'mongodb';

const uri = process.env.MONGODB_URI || process.env.MONGO_URL;

export default async function handler(req, res) {
    // تفعيل الـ CORS
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    let client;
    try {
        client = new MongoClient(uri);
        await client.connect();
        const db = client.db('safira');

        const { method, query } = req;


// ----------------------------------------------------
        // مسار موقع المندوب (/api/courier-location) داخل couriers.js
        // ----------------------------------------------------
        const isCourierLocationRequest =
            query.action === 'courier-location' ||
            (req.url && req.url.includes('/courier-location'));

        if (isCourierLocationRequest) {
            const locationsCollection = db.collection('courier_locations');

            if (method === 'GET') {
                const data = await locationsCollection.find({}).limit(100).toArray();
                return res.status(200).json(data);
            }

            if (method === 'POST') {
                const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
                await locationsCollection.insertOne({ ...body, updatedAt: new Date() });
                return res.status(200).json({ success: true });
            }

            res.setHeader('Allow', ['GET', 'POST', 'OPTIONS']);
            return res.status(405).json({ success: false, message: 'Method not allowed' });
        }

        
        // ----------------------------------------------------
        // 1. مسار الأسعار والعمولات (Rates) المدمج لتجنب خطأ 404
        // ----------------------------------------------------
        const isRatesRequest = query.action === 'rates' || (req.url && req.url.includes('/rates'));
        if (isRatesRequest) {
            const ratesCollection = db.collection('rates');
            
            if (method === 'GET') {
                const data = await ratesCollection.findOne({ type: 'shipping_rates_config' });
                return res.status(200).json(data || { rates: [], courierRates: [] });
            }
            
            if (method === 'POST') {
                let body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
                
                await ratesCollection.updateOne(
                    { type: 'shipping_rates_config' },
                    { 
                        $set: { 
                            rates: Array.isArray(body.rates) ? body.rates : [], 
                            courierRates: Array.isArray(body.courierRates) ? body.courierRates : [],
                            updatedAt: new Date()
                        } 
                    },
                    { upsert: true }
                );
                return res.status(200).json({ success: true, message: "تم الحفظ سحابياً بنجاح" });
            }

            res.setHeader('Allow', ['GET', 'POST']);
            return res.status(405).json({ success: false, message: `Method ${method} Not Allowed for rates` });
        }

        const collection = db.collection('couriers');

        // ----------------------------------------------------
        // 2. مسار تسجيل دخول المندوب (Login) من بيانات الإدارة في MongoDB
        // ----------------------------------------------------
        const isLoginRequest =
            query.action === 'login' ||
            (req.url && (req.url.includes('/couriers/login') || req.url.includes('/courier-login')));

        if (isLoginRequest) {
            if (method !== 'POST') {
                res.setHeader('Allow', ['POST']);
                return res.status(405).json({ success: false, message: 'Method not allowed for login' });
            }

            const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            const identifier = String(
                body.phone || body.username || body.email || body.code || body.id || ''
            ).trim();
            const password = String(body.password || body.pin || '').trim();

            if (!identifier || !password) {
                return res.status(400).json({
                    success: false,
                    message: 'يرجى إدخال رقم الهاتف (أو اسم المستخدم) وكلمة المرور'
                });
            }

            const courier = await collection.findOne({
                $or: [
                    { phone: identifier },
                    { mobile: identifier },
                    { username: identifier },
                    { email: identifier },
                    { code: identifier },
                    { id: identifier }
                ]
            });

            if (!courier) {
                return res.status(401).json({
                    success: false,
                    message: 'بيانات المندوب غير مسجلة'
                });
            }

            const storedPassword = String(courier.password || courier.pin || '').trim();
            if (storedPassword && storedPassword !== password) {
                return res.status(401).json({
                    success: false,
                    message: 'كلمة المرور غير صحيحة'
                });
            }

            const { password: _removed, ...safeCourier } = courier;
            return res.status(200).json({
                success: true,
                courier: safeCourier
            });
        }

        // ----------------------------------------------------
        // 3. مسار المواقع (Locations)
        // ----------------------------------------------------
        const isLocationsRequest = query.action === 'locations' || (req.url && req.url.includes('/locations'));

        if (isLocationsRequest) {
            if (method === 'GET') {
                const couriers = await collection.find({}).toArray();
                return res.status(200).json(couriers);
            }
            
            res.setHeader('Allow', ['GET']);
            return res.status(405).json({ success: false, message: `Method ${method} Not Allowed for locations` });
        } else {
            // ----------------------------------------------------
            // 4. المسار الرئيسي للـ couriers (GET و POST)
            // ----------------------------------------------------
            if (method === 'GET') {
                const couriers = await collection.find({}).toArray();
                return res.status(200).json(couriers);
            }

            if (method === 'POST') {
                const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
                const newCourier = {
                    ...body,
                    createdAt: new Date(),
                    status: body.status || 'متاح'
                };
                const result = await collection.insertOne(newCourier);
                return res.status(201).json({ success: true, id: result.insertedId, courier: newCourier });
            }

            res.setHeader('Allow', ['GET', 'POST']);
            return res.status(405).json({ success: false, message: 'Method not allowed' });
        }

    } catch (error) {
        console.error("Couriers/Rates API Error:", error);
        return res.status(500).json({ success: false, message: 'خطأ في الاتصال بقاعدة البيانات', error: error.message });
    } finally {
        if (client) {
            await client.close();
        }
    }
}
