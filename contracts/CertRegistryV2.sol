// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract CertRegistryV2 {

    address public issuerA;
    address public approverB;
    address public immutable governance;

    event RolesChanged(
        address indexed oldIssuer,
        address indexed oldApprover,
        address newIssuer,
        address newApprover
    );

    event RevokeCancelled(
        string certificateId,
        uint256 indexed pid,
        address indexed cancelledBy
    );
    // Struktur data satu sertifikat
    struct Certificate {
        bytes32 pdfHash;
        address issuer;
        bool exists;
        bool revoked;
    }

    // Penyimpanan sertifikat berdasarkan ID
    mapping(string => Certificate) private certificates;

    enum RevokeStatus {
        None,
        Pending,
        Approved,
        Rejected,
        Cancelled
    }

    struct RevokeProposal {
        bytes32 baHash;
        RevokeStatus status;
    }

    uint256 private proposalCount;
    mapping(string => mapping(uint256 => address))
    public proposalProposer;
    mapping(string => uint256) public pendingProposalId;
    mapping(string => mapping(uint256 => RevokeProposal)) public revokeProposals;

    event RevokeProposed(
        string certificateId,
        uint256 indexed pid,
        bytes32 baHash,
        address indexed proposer
    );

    event RevokeReviewed(
        string certificateId,
        uint256 indexed pid,
        bool approved,
        address indexed reviewer
    );

    event Revoked(string certificateId, uint256 indexed pid);
        
    // Catatan peristiwa ketika sertifikat diterbitkan
    event Issued(
        string certificateId,
        bytes32 pdfHash,
        address indexed issuer
    );

    // Dijalankan sekali saat kontrak dibuat

    constructor(
        address _issuerA,
        address _approverB,
        address _governance
    ) {
        require(_governance != address(0), "Invalid governance");
        governance = _governance;

        _setRoles(_issuerA, _approverB);
    }

    function _setRoles(
        address newIssuer,
        address newApprover
    ) internal {
        require(newIssuer != address(0), "Invalid issuer");
        require(newApprover != address(0), "Invalid approver");
        require(newIssuer != newApprover, "A and B must differ");

        require(
            newIssuer != governance &&
            newApprover != governance,
            "Governance must be separate"
        );

        address oldIssuer = issuerA;
        address oldApprover = approverB;

        issuerA = newIssuer;
        approverB = newApprover;

        emit RolesChanged(
            oldIssuer,
            oldApprover,
            newIssuer,
            newApprover
        );
    }

    function setRoles(
        address newIssuer,
        address newApprover
    ) external {
        require(
            msg.sender == governance,
            "Only governance"
        );

        _setRoles(newIssuer, newApprover);
    }


    // Fungsi untuk menerbitkan sertifikat
    function issue(
        string calldata id,
        bytes32 pdfHash
    ) external {

        require(msg.sender == issuerA, "Only issuer A");
        require(bytes(id).length > 0, "ID is empty");
        require(pdfHash != bytes32(0), "Hash is empty");
        require(!certificates[id].exists, "ID already used");

        certificates[id] = Certificate({
            pdfHash: pdfHash,
            issuer: msg.sender,
            exists: true,
            revoked: false
        });

        emit Issued(id, pdfHash, msg.sender);
    }
    function proposeRevoke(string calldata id, bytes32 baHash) external {
        require(msg.sender == issuerA, "Only issuer A");

        Certificate storage cert = certificates[id];
        require(cert.exists, "Certificate not found");
        require(!cert.revoked, "Certificate already revoked");
        require(baHash != bytes32(0), "BA hash is empty");
        require(pendingProposalId[id] == 0, "Proposal already pending");

        uint256 pid = ++proposalCount;
        revokeProposals[id][pid] = RevokeProposal(baHash, RevokeStatus.Pending);
        pendingProposalId[id] = pid;
        proposalProposer[id][pid] = msg.sender;

        emit RevokeProposed(id, pid, baHash, msg.sender);
    }
    function reviewRevoke(string calldata id, uint256 pid, bool ok) external {
        require(msg.sender == approverB, "Only approver B");

        require(
            proposalProposer[id][pid] != msg.sender,
            "Proposer cannot review own proposal"
        );

        Certificate storage cert = certificates[id];
        require(cert.exists, "Certificate not found");
        require(!cert.revoked, "Certificate already revoked");
        require(pid != 0 && pendingProposalId[id] == pid, "Proposal is not pending");

        RevokeProposal storage proposal = revokeProposals[id][pid];
        proposal.status = ok ? RevokeStatus.Approved : RevokeStatus.Rejected;
        delete pendingProposalId[id];

        emit RevokeReviewed(id, pid, ok, msg.sender);
        if (ok) {
            cert.revoked = true;
            emit Revoked(id, pid);
        }
    }  
    
    function cancelPending(
        string calldata id,
        uint256 pid
    ) external {
        require(
            msg.sender == governance,
            "Only governance"
        );

        require(
            pid != 0 && pendingProposalId[id] == pid,
            "Proposal is not pending"
        );

        revokeProposals[id][pid].status =
            RevokeStatus.Cancelled;

        delete pendingProposalId[id];

        emit RevokeCancelled(id, pid, msg.sender);
    }

    // Fungsi untuk memeriksa sertifikat
    function check(
        string calldata id,
        bytes32 candidateHash
    ) external view returns (
        bool exists,
        bool hashMatches,
        bool isRevoked,
        address recordedIssuer
    ) {

        Certificate storage cert = certificates[id];

        return (
            cert.exists,
            cert.exists && cert.pdfHash == candidateHash,
            cert.revoked,
            cert.issuer
        );
    }
}