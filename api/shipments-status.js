import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.MONGODB_URI || process.env.MONGO_URL;

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
    res.setHeader(
        'Access-Control-Allow-Headers',
        'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
    );

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    let client;
    try {
        if (!uri) {
            return res.status(500).json({ success: false, message: 'MongoDB URI is missing in environment variables' });
        }

        client = new MongoClient(uri);
        await client.connect();
        const db = client.db('safira');
        const collection = db.collection('shipments');
        const safiraDataCol = db.collection('safiradatas');

        const syncCentral = async () => {
            try {
                const allShipments = await collection.find({}).toArray();
                await safiraDataCol.updateOne(
                    { singletonKey: 'main_db' },
                    { $set: { 'data.shipments': allShipments, updatedAt: new Date() } },
                    { upsert: true }
                );
            } catch (e) {
                console.error('Shipment Status Sync error:', e);
            }
        };

        if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
            const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
            const lookupId = String(
                req.query?.id || body.id || body._id || body.orderId || body.waybill || body.code || ''
            ).trim();

            if (!lookupId) {
                return res.status(400).json({ success: false, message: 'مُعرف الشحنة مطلوب' });
            }

            const updateFields = { updatedAt: new Date() };

            if (body.status !== undefined) updateFields.status = body.status;

           const reasonValue = body.statusReason ?? body.reason ?? body.statusNote ?? body.note;
if (reasonValue !== undefined) {
    updateFields.statusReason = body.statusReason ?? reasonValue;
    updateFields.reason = body.reason ?? reasonValue;
    updateFields.statusNote = body.statusNote ?? reasonValue;
    if (body.notes !== undefined) {
        updateFields.notes = body.notes;
    }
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
                'appliedStatusRule',
                'returnReason',
                'returnDate',
                'deliveryNote',
                'deliveryDate',
                'customerFeedback',
                'customerOpinion',
                'paymentMethod',
                'payMethod',
                'deduction'
            ];
            for (const key of valueFields) {
                if (body[key] !== undefined) {
                    updateFields[key] = body[key];
                }
            }

            const cleanId = lookupId.replace(/^#/, '');
            const withHash = `#${cleanId}`;
            const orFilters = [
                { id: lookupId }, { id: cleanId }, { id: withHash },
                { waybill: lookupId }, { waybill: cleanId }, { waybill: withHash },
                { code: lookupId }, { code: cleanId }, { code: withHash },
                { shipmentId: lookupId }, { shipmentId: cleanId }, { shipmentId: withHash },
                { _id: lookupId }, { _id: cleanId }
            ];
            if (ObjectId.isValid(cleanId)) {
                try {
                    const oid = new ObjectId(cleanId);
                    if (String(oid) === cleanId) {
                        orFilters.push({ _id: oid });
                    }
                } catch (_) {}
            }
            const filter = { $or: orFilters };

            const updateDoc = { $set: updateFields };

            if (Array.isArray(body.lifecycleHistory) && body.lifecycleHistory.length > 0) {
                updateDoc.$set.lifecycleHistory = body.lifecycleHistory;
            }
            if (Array.isArray(body.history) && body.history.length > 0) {
                updateDoc.$set.history = body.history;
            }

            const result = await collection.updateOne(filter, updateDoc);

          

           if (result.matchedCount === 0) {
            return res.status(404).json({ success: false, message: 'الشحنة غير موجودة' });
        }

        const updatedDoc = await collection.findOne(filter);
        await syncCentral();

        return res.status(200).json({
            success: true,
            message: 'تم تحديث حالة الشحنة بنجاح',
            updatedFields: Object.keys(updateFields),
            shipment: updatedDoc
        });

        return res.status(405).json({ error: 'Method not allowed' });
    } catch (error) {
        console.error('Shipment Status Error:', error);
        return res.status(500).json({ success: false, message: 'خطأ في الخادم' });
    } finally {
        if (client) await client.close();
    }
}
