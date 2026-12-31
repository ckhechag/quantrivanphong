export const FIRESTORE_RULES_CONSOLE_URL =
  'https://console.firebase.google.com/project/spiritual-aura-45xj8/firestore/databases/ai-studio-quntrvnphng-7de86954-f2df-4e7c-b988-6a9bd7324345/rules';

export const FIRESTORE_RULES_TEXT = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Default deny safety net
    match /{document=**} {
      allow read, write: if false;
    }

    function isSignedIn() {
      return request.auth != null && request.auth.token.email != null;
    }

    function isVerified() {
      return isSignedIn();
    }

    function userEmail() {
      return request.auth.token.email.lower();
    }

    function incoming() {
      return request.resource.data;
    }

    function existing() {
      return resource.data;
    }

    function isValidId(id) {
      return id is string && id.size() >= 1 && id.size() <= 128 && id.matches('^[a-zA-Z0-9_\\\\-]+$');
    }

    function isValidEmailId(id) {
      return id is string && id.size() >= 5 && id.size() <= 254 && id.matches('^[a-z0-9._%+\\\\-]+@[a-z0-9.\\\\-]+\\\\.[a-z]{2,}$');
    }

    function isValidTimestampField(val) {
      return val is timestamp || val is int || (val is string && val.size() <= 64);
    }

    function isActiveAccountData(data) {
      return (('isActive' in data) && data.isActive == true)
        || (!('isActive' in data) && ('status' in data) && data.status == 'active');
    }

    // 3-Tier Role Hierarchy: System Admin (software owner) -> Admin (Principal) -> User
    function isSystemAdmin() {
      return isSignedIn() && (
        userEmail() == 'ckhechag@gmail.com' ||
        exists(/databases/$(database)/documents/system_admins/$(userEmail()))
      );
    }

    function isNotRevoked() {
      return isSystemAdmin() || (
        isSignedIn() && !exists(/databases/$(database)/documents/revoked_admins/$(userEmail()))
      );
    }

    function isKpiAdmin() {
      return isSystemAdmin() || (
        isSignedIn()
        && isNotRevoked()
        && exists(/databases/$(database)/documents/kpi_accounts/$(userEmail()))
        && get(/databases/$(database)/documents/kpi_accounts/$(userEmail())).data.role == 'admin'
        && isActiveAccountData(get(/databases/$(database)/documents/kpi_accounts/$(userEmail())).data)
      );
    }

    function isValidTask(data) {
      return data.keys().hasAll(['id', 'userId', 'title', 'status', 'updatedAt'])
        && data.keys().hasOnly([
          'id', 'userId', 'userEmail', 'title', 'shortDescription', 'linkUrl',
          'status', 'priority', 'startDate', 'dueDate', 'detailedNotes',
          'attachments', 'syncToCalendar', 'createdAt', 'updatedAt'
        ])
        && isValidId(data.id)
        && data.userId is string && data.userId.size() <= 128 && data.userId == request.auth.uid
        && (!('userEmail' in data) || (data.userEmail is string && data.userEmail.size() <= 254))
        && data.title is string && data.title.size() >= 1 && data.title.size() <= 512
        && data.status is string && data.status.size() <= 64 && data.status in ['pending', 'in_progress', 'completed']
        && (!('shortDescription' in data) || (data.shortDescription is string && data.shortDescription.size() <= 2048))
        && (!('linkUrl' in data) || (data.linkUrl is string && data.linkUrl.size() <= 2048))
        && (!('priority' in data) || (data.priority is string && data.priority.size() <= 32 && data.priority in ['low', 'medium', 'high']))
        && (!('startDate' in data) || (data.startDate is string && data.startDate.size() <= 64))
        && (!('dueDate' in data) || (data.dueDate is string && data.dueDate.size() <= 64))
        && (!('detailedNotes' in data) || (data.detailedNotes is string && data.detailedNotes.size() <= 16000))
        && (!('attachments' in data) || (data.attachments is list && data.attachments.size() <= 20 && (data.attachments.size() == 0 || data.attachments[0] is map)))
        && (!('syncToCalendar' in data) || data.syncToCalendar is bool)
        && (!('createdAt' in data) || isValidTimestampField(data.createdAt))
        && isValidTimestampField(data.updatedAt);
    }

    function isValidOfficialDocument(data) {
      return data.keys().hasAll(['id', 'userId', 'documentType', 'summary', 'updatedAt'])
        && data.keys().hasOnly([
          'id', 'userId', 'userEmail', 'documentType', 'docNumber', 'summary',
          'source', 'releaseDate', 'year', 'attachments', 'driveFolderId',
          'createdAt', 'updatedAt'
        ])
        && isValidId(data.id)
        && data.userId is string && data.userId.size() <= 128 && data.userId == request.auth.uid
        && (!('userEmail' in data) || (data.userEmail is string && data.userEmail.size() <= 254))
        && data.documentType is string && data.documentType.size() <= 64 && data.documentType in ['đi', 'đến']
        && data.summary is string && data.summary.size() >= 1 && data.summary.size() <= 4096
        && (!('docNumber' in data) || (data.docNumber is string && data.docNumber.size() <= 256))
        && (!('source' in data) || (data.source is string && data.source.size() <= 512))
        && (!('releaseDate' in data) || (data.releaseDate is string && data.releaseDate.size() <= 64))
        && (!('year' in data) || (data.year is int && data.year >= 1900 && data.year <= 2100))
        && (!('attachments' in data) || (data.attachments is list && data.attachments.size() <= 20 && (data.attachments.size() == 0 || data.attachments[0] is map)))
        && (!('driveFolderId' in data) || (data.driveFolderId is string && data.driveFolderId.size() <= 256))
        && (!('createdAt' in data) || isValidTimestampField(data.createdAt))
        && isValidTimestampField(data.updatedAt);
    }

    function isValidUserActivity(data) {
      return data.keys().hasAll(['id', 'userId', 'action', 'module'])
        && data.keys().hasOnly([
          'id', 'userId', 'userEmail', 'userName', 'action',
          'module', 'details', 'createdAt', 'timestamp'
        ])
        && isValidId(data.id)
        && data.userId is string && data.userId.size() <= 128 && data.userId == request.auth.uid
        && data.action is string && data.action.size() >= 1 && data.action.size() <= 256
        && data.module is string && data.module.size() <= 64 && data.module in ['kpi', 'calendar_vn', 'calendar_khmer', 'task', 'document', 'official_document', 'system', 'auth']
        && (!('userEmail' in data) || (data.userEmail is string && data.userEmail.size() <= 256))
        && (!('userName' in data) || (data.userName is string && data.userName.size() <= 256))
        && (!('details' in data) || (data.details is string && data.details.size() <= 2048))
        && (!('createdAt' in data) || (data.createdAt is string && data.createdAt.size() <= 64))
        && (!('timestamp' in data) || data.timestamp is int);
    }

    function isValidKpiAccount(data) {
      return data.keys().hasAll(['id', 'email', 'fullName', 'role', 'isActive', 'createdByEmail', 'createdAt', 'updatedAt'])
        && data.keys().hasOnly([
          'id', 'email', 'fullName', 'position', 'department', 'schoolName', 'phone',
          'role', 'isActive', 'status', 'tenantAdminEmail', 'userUid',
          'createdByEmail', 'activatedAt', 'lastLoginAt', 'createdAt', 'updatedAt'
        ])
        && isValidEmailId(data.id)
        && isValidEmailId(data.email)
        && data.id == data.email
        && data.fullName is string && data.fullName.size() >= 1 && data.fullName.size() <= 200
        && (!('position' in data) || (data.position is string && data.position.size() <= 120))
        && (!('department' in data) || (data.department is string && data.department.size() <= 160))
        && (!('schoolName' in data) || (data.schoolName is string && data.schoolName.size() <= 200))
        && (!('phone' in data) || (data.phone is string && data.phone.size() <= 32))
        && data.role is string && data.role in ['admin', 'user']
        && data.isActive is bool
        && (!('status' in data) || (data.status is string && data.status in ['active', 'inactive']))
        && (!('tenantAdminEmail' in data) || isValidEmailId(data.tenantAdminEmail))
        && (!('userUid' in data) || (data.userUid is string && data.userUid.size() <= 128))
        && isValidEmailId(data.createdByEmail)
        && (!('activatedAt' in data) || data.activatedAt is int)
        && (!('lastLoginAt' in data) || data.lastLoginAt is int)
        && data.createdAt is int
        && data.updatedAt is int;
    }

    function isValidKpiAssignment(data) {
      return data.keys().hasAll([
          'id', 'title', 'description', 'priority', 'startDate', 'dueDate',
          'attachments', 'adminEmail', 'adminName', 'assigneeEmail', 'assigneeName',
          'status', 'rejectionCount', 'history', 'periodMonth', 'periodQuarter',
          'periodYear', 'createdAt', 'updatedAt'
        ])
        && data.keys().hasOnly([
          'id', 'batchId', 'batchTotal', 'tenantAdminEmail',
          'title', 'description', 'priority', 'startDate', 'dueDate',
          'linkUrl', 'attachments', 'adminEmail', 'adminName', 'assigneeEmail',
          'assigneeName', 'assigneeDepartment', 'status', 'acceptedAt',
          'latestReport', 'latestReview', 'rejectionCount', 'history',
          'periodMonth', 'periodQuarter', 'periodYear', 'createdAt', 'updatedAt'
        ])
        && isValidId(data.id)
        && (!('batchId' in data) || isValidId(data.batchId))
        && (!('batchTotal' in data) || (data.batchTotal is int && data.batchTotal >= 1 && data.batchTotal <= 500))
        && (!('tenantAdminEmail' in data) || isValidEmailId(data.tenantAdminEmail))
        && data.title is string && data.title.size() >= 1 && data.title.size() <= 512
        && data.description is string && data.description.size() <= 8000
        && data.priority is string && data.priority in ['low', 'medium', 'high']
        && data.startDate is string && data.startDate.size() <= 32
        && data.dueDate is string && data.dueDate.size() <= 32
        && (!('linkUrl' in data) || (data.linkUrl is string && data.linkUrl.size() <= 2048))
        && data.attachments is list && data.attachments.size() <= 20 && (data.attachments.size() == 0 || data.attachments[0] is map)
        && isValidEmailId(data.adminEmail)
        && data.adminName is string && data.adminName.size() >= 1 && data.adminName.size() <= 200
        && isValidEmailId(data.assigneeEmail)
        && data.assigneeName is string && data.assigneeName.size() >= 1 && data.assigneeName.size() <= 200
        && (!('assigneeDepartment' in data) || (data.assigneeDepartment is string && data.assigneeDepartment.size() <= 160))
        && data.status is string && data.status in ['assigned', 'accepted', 'submitted', 'rejected', 'approved']
        && (!('acceptedAt' in data) || data.acceptedAt is int)
        && (!('latestReport' in data) || (
          data.latestReport is map
          && data.latestReport.progressPercent is int
          && data.latestReport.progressPercent >= 0
          && data.latestReport.progressPercent <= 100
          && data.latestReport.reportContent is string
          && data.latestReport.reportContent.size() <= 8000
          && data.latestReport.attachments is list
          && data.latestReport.attachments.size() <= 20
        ))
        && (!('latestReview' in data) || (
          data.latestReview is map
          && data.latestReview.decision is string
          && data.latestReview.decision in ['approved', 'rejected']
        ))
        && data.rejectionCount is int && data.rejectionCount >= 0 && data.rejectionCount <= 1000
        && data.history is list && data.history.size() <= 50 && (data.history.size() == 0 || data.history[0] is map)
        && data.periodMonth is int && data.periodMonth >= 1 && data.periodMonth <= 12
        && data.periodQuarter is int && data.periodQuarter >= 1 && data.periodQuarter <= 4
        && data.periodYear is int && data.periodYear >= 2000 && data.periodYear <= 2100
        && data.createdAt is int
        && data.updatedAt is int;
    }

    function isValidKpiNotification(data) {
      return data.keys().hasAll([
          'id', 'recipientEmail', 'senderEmail', 'senderName',
          'assignmentId', 'assignmentTitle', 'type', 'message', 'isRead', 'createdAt'
        ])
        && data.keys().hasOnly([
          'id', 'recipientEmail', 'senderEmail', 'senderName', 'tenantAdminEmail',
          'assignmentId', 'assignmentTitle', 'batchId', 'type', 'message',
          'priority', 'dueDate', 'attachmentCount', 'rejectionReason',
          'kpiScore', 'isRead', 'createdAt'
        ])
        && isValidId(data.id)
        && isValidEmailId(data.recipientEmail)
        && isValidEmailId(data.senderEmail)
        && (!('tenantAdminEmail' in data) || isValidEmailId(data.tenantAdminEmail))
        && (!('batchId' in data) || isValidId(data.batchId))
        && data.senderName is string && data.senderName.size() >= 1 && data.senderName.size() <= 200
        && isValidId(data.assignmentId)
        && data.assignmentTitle is string && data.assignmentTitle.size() >= 1 && data.assignmentTitle.size() <= 512
        && data.type is string && data.type in ['new_assignment', 'user_accepted', 'user_submitted', 'admin_rejected', 'admin_approved']
        && data.message is string && data.message.size() >= 1 && data.message.size() <= 1000
        && (!('priority' in data) || (data.priority is string && data.priority in ['low', 'medium', 'high']))
        && (!('dueDate' in data) || (data.dueDate is string && data.dueDate.size() <= 32))
        && (!('attachmentCount' in data) || (data.attachmentCount is int && data.attachmentCount >= 0 && data.attachmentCount <= 50))
        && (!('rejectionReason' in data) || (data.rejectionReason is string && data.rejectionReason.size() <= 2000))
        && (!('kpiScore' in data) || (data.kpiScore is int && data.kpiScore >= 0 && data.kpiScore <= 100))
        && data.isRead is bool
        && data.createdAt is int;
    }

    function isValidRevokedAccount(data) {
      return data.keys().hasAll([
          'id', 'email', 'fullName', 'action', 'revokedBySystemAdmin', 'revokedAt'
        ])
        && data.keys().hasOnly([
          'id', 'email', 'fullName', 'schoolName', 'action',
          'revokedBySystemAdmin', 'reason', 'revokedAt', 'purgedSummary'
        ])
        && isValidEmailId(data.id)
        && isValidEmailId(data.email)
        && data.id == data.email
        && data.fullName is string && data.fullName.size() >= 1 && data.fullName.size() <= 200
        && (!('schoolName' in data) || (data.schoolName is string && data.schoolName.size() <= 200))
        && data.action is string && data.action in ['locked', 'deleted']
        && isValidEmailId(data.revokedBySystemAdmin)
        && (!('reason' in data) || (data.reason is string && data.reason.size() <= 500))
        && data.revokedAt is int
        && (!('purgedSummary' in data) || data.purgedSummary is map);
    }

    function isValidSystemAdmin(data) {
      return data.keys().hasAll(['id', 'email', 'role', 'updatedAt'])
        && data.keys().hasOnly(['id', 'email', 'fullName', 'role', 'userUid', 'lastLoginAt', 'updatedAt'])
        && isValidEmailId(data.id)
        && isValidEmailId(data.email)
        && data.id == data.email
        && (!('fullName' in data) || (data.fullName is string && data.fullName.size() <= 200))
        && data.role == 'system_admin'
        && (!('userUid' in data) || (data.userUid is string && data.userUid.size() <= 128))
        && (!('lastLoginAt' in data) || data.lastLoginAt is int)
        && data.updatedAt is int;
    }

    // System Admins (owner ckhechag@gmail.com is permanently locked and cannot be deleted)
    match /system_admins/{emailId} {
      allow get: if isSignedIn() && isValidEmailId(emailId) && (isSystemAdmin() || emailId == userEmail());
      allow list: if isSystemAdmin();
      allow create, update: if isSystemAdmin()
        && isValidEmailId(emailId)
        && isValidSystemAdmin(incoming())
        && incoming().id == emailId
        && incoming().email == emailId;
      allow delete: if isSystemAdmin() && isValidEmailId(emailId) && emailId != 'ckhechag@gmail.com';
    }

    // Revoked Admins (System Admin owner control + real-time client lockout listener)
    match /revoked_admins/{emailId} {
      allow get: if isVerified() && isValidEmailId(emailId) && (
        isSystemAdmin()
        || emailId == userEmail()
        || (
          exists(/databases/$(database)/documents/kpi_accounts/$(userEmail()))
          && get(/databases/$(database)/documents/kpi_accounts/$(userEmail())).data.tenantAdminEmail == emailId
        )
      );
      allow list: if isSystemAdmin();
      allow create, update: if isSystemAdmin()
        && isValidEmailId(emailId)
        && isValidRevokedAccount(incoming())
        && incoming().id == emailId
        && incoming().email == emailId;
      allow delete: if isSystemAdmin() && isValidEmailId(emailId);
    }

    // Existing private collections (+ System Admin purge read/list/delete access)
    match /tasks/{taskId} {
      allow get: if isSignedIn() && isValidId(taskId) && (
        isSystemAdmin()
        || (resource != null && (existing().userId == request.auth.uid || existing().userEmail == userEmail()))
      );
      allow list: if isSignedIn() && (
        isSystemAdmin()
        || resource.data.userId == request.auth.uid
        || resource.data.userEmail == userEmail()
      );
      allow create: if isVerified() && isNotRevoked() && isValidId(taskId) && isValidTask(incoming()) && incoming().id == taskId;
      allow update: if isVerified()
        && isNotRevoked()
        && isValidId(taskId)
        && isValidTask(incoming())
        && existing().userId == request.auth.uid
        && incoming().userId == existing().userId
        && incoming().id == existing().id
        && incoming().diff(existing()).affectedKeys().hasOnly([
          'userEmail', 'title', 'shortDescription', 'linkUrl', 'status', 'priority',
          'startDate', 'dueDate', 'detailedNotes', 'attachments',
          'syncToCalendar', 'updatedAt'
        ]);
      allow delete: if isVerified() && isValidId(taskId) && (
        isSystemAdmin()
        || existing().userId == request.auth.uid
        || existing().userEmail == userEmail()
      );
    }

    match /official_documents/{docId} {
      allow get: if isSignedIn() && isValidId(docId) && (
        isSystemAdmin()
        || (resource != null && (existing().userId == request.auth.uid || existing().userEmail == userEmail()))
      );
      allow list: if isSignedIn() && (
        isSystemAdmin()
        || resource.data.userId == request.auth.uid
        || resource.data.userEmail == userEmail()
      );
      allow create: if isVerified() && isNotRevoked() && isValidId(docId) && isValidOfficialDocument(incoming()) && incoming().id == docId;
      allow update: if isVerified()
        && isNotRevoked()
        && isValidId(docId)
        && isValidOfficialDocument(incoming())
        && existing().userId == request.auth.uid
        && incoming().userId == existing().userId
        && incoming().id == existing().id
        && incoming().diff(existing()).affectedKeys().hasOnly([
          'userEmail', 'documentType', 'docNumber', 'summary', 'source',
          'releaseDate', 'year', 'attachments', 'driveFolderId', 'updatedAt'
        ]);
      allow delete: if isVerified() && isValidId(docId) && (
        isSystemAdmin()
        || existing().userId == request.auth.uid
        || existing().userEmail == userEmail()
      );
    }

    match /user_activities/{activityId} {
      allow get: if isSignedIn() && isValidId(activityId) && (
        isSystemAdmin()
        || (resource != null && (existing().userId == request.auth.uid || existing().userEmail == userEmail()))
      );
      allow list: if isSignedIn() && (
        isSystemAdmin()
        || resource.data.userId == request.auth.uid
        || resource.data.userEmail == userEmail()
      );
      allow create: if isVerified() && isNotRevoked() && isValidId(activityId) && isValidUserActivity(incoming()) && incoming().id == activityId;
      allow update: if false;
      allow delete: if isVerified() && isValidId(activityId) && (
        isSystemAdmin()
        || existing().userId == request.auth.uid
        || existing().userEmail == userEmail()
      );
    }

    // KPI School Management collections (Tenant-isolated by tenantAdminEmail)
    match /kpi_accounts/{emailId} {
      // Single-doc get: owner, self (even when doc doesn't exist yet), or same-tenant Admin (plus existence check when doc doesn't exist)
      allow get: if isVerified() && isValidEmailId(emailId) && (
        isSystemAdmin()
        || emailId == userEmail()
        || (resource == null && isKpiAdmin())
        || (resource != null && isKpiAdmin() && (
          existing().tenantAdminEmail == userEmail()
          || existing().createdByEmail == userEmail()
        ))
      );
      // Collection list: owner, same-tenant Admin, or strictly self by email field (supports legacy non-email doc IDs)
      allow list: if isVerified() && (
        isSystemAdmin()
        || resource.data.email == userEmail()
        || (isKpiAdmin() && resource.data.tenantAdminEmail == userEmail())
        || (isKpiAdmin() && resource.data.createdByEmail == userEmail())
      );
      allow create: if isVerified()
        && isNotRevoked()
        && isValidEmailId(emailId)
        && isValidKpiAccount(incoming())
        && incoming().id == emailId
        && incoming().email == emailId
        && (
          isSystemAdmin()
          || (
            isKpiAdmin()
            && incoming().role == 'user'
            && (!('tenantAdminEmail' in incoming()) || incoming().tenantAdminEmail == userEmail())
          )
        );
      allow update: if isVerified()
        && isNotRevoked()
        && isValidEmailId(emailId)
        && isValidKpiAccount(incoming())
        && incoming().id == existing().id
        && incoming().email == existing().email
        && (!('createdAt' in existing()) || incoming().createdAt == existing().createdAt)
        && (
          isSystemAdmin()
          || (
            isKpiAdmin()
            && existing().role == 'user'
            && incoming().role == 'user'
            && (existing().tenantAdminEmail == userEmail() || existing().createdByEmail == userEmail())
            && (!('tenantAdminEmail' in incoming()) || incoming().tenantAdminEmail == userEmail())
          )
          || (
            emailId == userEmail()
            && incoming().role == existing().role
            && (!('isActive' in existing()) || incoming().isActive == existing().isActive)
            && (!('status' in existing()) || incoming().status == existing().status)
            && (!('createdByEmail' in existing()) || incoming().createdByEmail == existing().createdByEmail)
            && incoming().diff(existing()).affectedKeys().hasOnly(['lastLoginAt', 'activatedAt', 'updatedAt', 'userUid'])
          )
        );
      allow delete: if isVerified() && isValidEmailId(emailId) && (
        isSystemAdmin()
        || (
          isKpiAdmin()
          && existing().role == 'user'
          && (existing().tenantAdminEmail == userEmail() || existing().createdByEmail == userEmail())
        )
      );
    }

    match /kpi_assignments/{assignmentId} {
      allow get: if isVerified() && isValidId(assignmentId) && (
        isSystemAdmin()
        || (resource != null && isNotRevoked() && existing().assigneeEmail == userEmail())
        || (resource != null && isKpiAdmin() && (
          existing().adminEmail == userEmail()
          || existing().tenantAdminEmail == userEmail()
        ))
      );
      allow list: if isVerified() && (
        isSystemAdmin()
        || (isNotRevoked() && resource.data.assigneeEmail == userEmail())
        || (isKpiAdmin() && resource.data.adminEmail == userEmail())
        || (isKpiAdmin() && resource.data.tenantAdminEmail == userEmail())
      );
      allow create: if isVerified()
        && isNotRevoked()
        && isValidId(assignmentId)
        && isValidKpiAssignment(incoming())
        && incoming().id == assignmentId
        && (
          isSystemAdmin()
          || (isKpiAdmin() && incoming().adminEmail == userEmail())
        );
      allow update: if isVerified()
        && isNotRevoked()
        && isValidId(assignmentId)
        && isValidKpiAssignment(incoming())
        && incoming().id == existing().id
        && incoming().adminEmail == existing().adminEmail
        && incoming().assigneeEmail == existing().assigneeEmail
        && incoming().createdAt == existing().createdAt
        && (
          isSystemAdmin()
          || (isKpiAdmin() && (
            existing().adminEmail == userEmail()
            || existing().tenantAdminEmail == userEmail()
          ))
          || (
            existing().assigneeEmail == userEmail()
            && existing().status != 'approved'
            && incoming().status in ['accepted', 'submitted']
            && incoming().rejectionCount == existing().rejectionCount
            && incoming().diff(existing()).affectedKeys().hasOnly([
              'status', 'acceptedAt', 'latestReport', 'history', 'updatedAt'
            ])
          )
        );
      allow delete: if isVerified() && isValidId(assignmentId) && (
        isSystemAdmin()
        || (isKpiAdmin() && (
          existing().adminEmail == userEmail()
          || existing().tenantAdminEmail == userEmail()
        ))
      );
    }

    match /kpi_notifications/{notificationId} {
      allow get: if isVerified() && isValidId(notificationId) && (
        isSystemAdmin()
        || (resource != null && isNotRevoked() && existing().recipientEmail == userEmail())
      );
      allow list: if isVerified() && (
        isSystemAdmin()
        || (isNotRevoked() && resource.data.recipientEmail == userEmail())
      );
      allow create: if isVerified()
        && isNotRevoked()
        && isValidId(notificationId)
        && isValidKpiNotification(incoming())
        && incoming().id == notificationId
        && incoming().senderEmail == userEmail()
        && (
          isSystemAdmin()
          || isKpiAdmin()
          || (
            exists(/databases/$(database)/documents/kpi_assignments/$(incoming().assignmentId))
            && get(/databases/$(database)/documents/kpi_assignments/$(incoming().assignmentId)).data.assigneeEmail == userEmail()
          )
        );
      allow update: if isVerified()
        && isNotRevoked()
        && isValidId(notificationId)
        && isValidKpiNotification(incoming())
        && existing().recipientEmail == userEmail()
        && incoming().recipientEmail == existing().recipientEmail
        && incoming().senderEmail == existing().senderEmail
        && incoming().assignmentId == existing().assignmentId
        && incoming().diff(existing()).affectedKeys().hasOnly(['isRead']);
      allow delete: if isVerified() && isValidId(notificationId) && (
        isSystemAdmin()
        || existing().recipientEmail == userEmail()
      );
    }
  }
}`;
