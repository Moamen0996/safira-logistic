import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.MONGODB_URI || process.env.MONGO_URL;

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    let client;
    try {
        client = new MongoClient(uri);
        await client.connect();
        const db = client.db('safira');
        const collection = db.collection('shipments');

        if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
            const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            const lookupId = String(body.id || body._id || body.orderId || body.waybill || body.code || '').trim();

            if (!lookupId) {
                return res.status(400).json({ success: false, message: 'مُعرف الشحنة مطلوب' });
            }

            const updateFields = { updatedAt: new Date() };

            if (body.status !== undefined) updateFields.status = body.status;
            if (body.notes !== undefined || body.note !== undefined) {
                updateFields.notes = body.notes ?? body.note;
            }
            if (body.location !== undefined) updateFields.currentLocation = body.location;

            // علامات دورة حياة الشحنة والمرتجعات والمخزن والتاجر
            const booleanFields = [
                'warehouseReceived',
                'returnAssignedToWarehouse',
                'warehouseApproved',
                'assignedToMerchant',
                'requiresWarehouseReturn'
            ];
            for (const key of booleanFields) {
                if (typeof body[key] === 'boolean') {
                    updateFields[key] = body[key];
                }
            }

            const valueFields = [
                'warehouseReturnStatus',
                'receivedAt',
                'warehouseApprovedAt',
                'warehouseApprovedBy',
                'warehouseReceiverName',
                'returnAssignedBy',
                'returnSubmittedAt',
                'returnAssignedAt',
                'assignedToMerchantAt',
                'assignedToMerchantBy',
                'appliedStatusRule'
            ];
            for (const key of valueFields) {
                if (body[key] !== undefined) {
                    updateFields[key] = body[key];
                }
            }

            const orFilters = [
                { id: lookupId },
                { waybill: lookupId },
                { code: lookupId },
                { _id: lookupId }
            ];
            if (ObjectId.isValid(lookupId) && String(new ObjectId(lookupId)) === lookupId) {
                orFilters.push({ _id: new ObjectId(lookupId) });
            }
            const filter = { $or: orFilters };

            const updateDoc = { $set: updateFields };

            if (Array.isArray(body.lifecycleHistory) && body.lifecycleHistory.length > 0) {
                updateDoc.$set.lifecycleHistory = body.lifecycleHistory;
            }

            const result = await collection.updateOne(filter, updateDoc);

            if (result.matchedCount === 0) {
                return res.status(404).json({ success: false, message: 'الشحنة غير موجودة' });
            }

            return res.status(200).json({
                success: true,
                message: 'تم تحديث حالة الشحنة بنجاح',
                updatedFields: Object.keys(updateFields)
            });
        }

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (error) {
        console.error('Shipment Status Error:', error);
        return res.status(500).json({ success: false, message: 'خطأ في الخادم' });
    } finally {
        if (client) await client.close();
    }
}
